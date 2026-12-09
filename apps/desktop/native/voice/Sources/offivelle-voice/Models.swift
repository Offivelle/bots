import CoreML
import CryptoKit
import FluidAudio
import Foundation

/// Where the voice models live, and getting them ready: downloaded once (about 0.8 GB), then
/// loaded from disk in seconds.
///   asr/parakeet-ultra  Parakeet TDT 0.6B v3 "Ultra", 25 European languages (CC-BY-4.0)
///   vad                 Silero VAD v6 (MIT)
///   smart-turn          Smart Turn v3.2: has the speaker finished their thought? (BSD-2)
///   kokoro              Kokoro-82M voices (Apache-2.0)
struct ModelPaths {
  let root: URL
  var asr: URL { root.appendingPathComponent("asr/parakeet-ultra") }
  var vad: URL { root.appendingPathComponent("vad") }
  var turn: URL { root.appendingPathComponent("smart-turn") }
  var kokoro: URL { root.appendingPathComponent("kokoro") }
}

struct LoadedModels {
  let asr: AsrManager
  let vad: VadManager
  let turn: SmartTurn
  let tts: KokoroAneManager?
}

enum Models {
  static func prepare(_ paths: ModelPaths, voices: [String]) async throws -> LoadedModels {
    try FileManager.default.createDirectory(at: paths.root, withIntermediateDirectories: true)
    let progress = { (what: String) -> ProgressHandler in
      { p in Output.emit("progress", ["what": what, "fraction": (p.fractionCompleted * 100).rounded() / 100]) }
    }

    let vad = try await VadManager(
      config: VadConfig(defaultThreshold: 0.85), modelDirectory: paths.vad, progressHandler: progress("vad"))
    let turn = try await SmartTurn.load(from: paths.turn)

    // Kokoro can crash on macOS 26.4–26.5 (an Apple bug fixed in 26.6): the page speaks instead.
    var tts: KokoroAneManager?
    let os = ProcessInfo.processInfo.operatingSystemVersion
    if os.majorVersion == 26 && (os.minorVersion == 4 || os.minorVersion == 5) {
      Output.error("Natural voices need macOS 26.6 or newer; using the Mac's own voice.")
    } else {
      Output.emit("progress", ["what": "voices", "fraction": 0])
      let manager = KokoroAneManager(
        defaultVoice: voices.first ?? "af_heart", directory: paths.kokoro)
      try await manager.initialize(preloadVoices: Set(voices))
      Output.emit("progress", ["what": "voices", "fraction": 1])
      tts = manager
    }

    let models = try await AsrModels.downloadAndLoad(
      to: paths.asr, version: .ultra, progressHandler: progress("words"))
    let asr = AsrManager(config: .default)
    try await asr.loadModels(models)
    return LoadedModels(asr: asr, vad: vad, turn: turn, tts: tts)
  }
}

/// Smart Turn v3.2 (CoreML, from aufklarer/Smart-Turn-v3.2-CoreML at a pinned revision): given the
/// last 8 s of speech, how likely it is that the speaker has finished their turn. About 4 ms.
final class SmartTurn {
  static let window = 128_000  // 8 s at 16 kHz
  private static let revision = "75f069717f500947195fa1945c46ddb472559cff"
  private static let files: [(path: String, sha256: String?)] = [
    ("smart_turn.mlmodelc/coremldata.bin", "9245ac99889c9d738cba6c89da9e851fd16488bf8effbc15a109d06b401c9383"),
    ("smart_turn.mlmodelc/analytics/coremldata.bin", "1646746d0029e78d26be065e62602d4f89e51013ec238b653adf7d7d21057f89"),
    ("smart_turn.mlmodelc/model.mil", nil),
    ("smart_turn.mlmodelc/weights/weight.bin", "b6295316741a0149e1fcab7cdf030e1b9bfb0eef778207accee91a2a9703a39c"),
  ]

  private let model: MLModel
  private let input: MLMultiArray

  private init(model: MLModel) throws {
    self.model = model
    input = try MLMultiArray(shape: [1, NSNumber(value: Self.window)], dataType: .float32)
  }

  static func load(from dir: URL) async throws -> SmartTurn {
    let compiled = dir.appendingPathComponent("smart_turn.mlmodelc")
    let ready = dir.appendingPathComponent(".ready-\(revision)")
    if !FileManager.default.fileExists(atPath: ready.path) {
      Output.emit("progress", ["what": "turns", "fraction": 0])
      for (i, file) in files.enumerated() {
        let url = URL(
          string: "https://huggingface.co/aufklarer/Smart-Turn-v3.2-CoreML/resolve/\(revision)/\(file.path)")!
        let (data, response) = try await URLSession.shared.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
          throw VoiceError("couldn't download the turn model (\(file.path))")
        }
        if let want = file.sha256 {
          let got = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
          guard got == want else { throw VoiceError("the turn model didn't match its checksum") }
        }
        let target = dir.appendingPathComponent(file.path)
        try FileManager.default.createDirectory(
          at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: target, options: .atomic)
        Output.emit("progress", ["what": "turns", "fraction": Double(i + 1) / Double(files.count)])
      }
      FileManager.default.createFile(atPath: ready.path, contents: Data())
    }
    let config = MLModelConfiguration()
    config.computeUnits = .cpuAndNeuralEngine
    return try SmartTurn(model: try MLModel(contentsOf: compiled, configuration: config))
  }

  /// Probability (0–1) that the turn is over, from the most recent audio (16 kHz, newest last).
  func probability(_ audio: ArraySlice<Float>) -> Float {
    let tail = audio.suffix(Self.window)
    let pointer = input.dataPointer.bindMemory(to: Float.self, capacity: Self.window)
    let pad = Self.window - tail.count
    pointer.initialize(repeating: 0, count: pad)
    tail.withUnsafeBufferPointer { src in
      (pointer + pad).initialize(from: src.baseAddress!, count: tail.count)
    }
    do {
      let result = try model.prediction(
        from: MLDictionaryFeatureProvider(dictionary: ["audio": MLFeatureValue(multiArray: input)]))
      return result.featureValue(for: "probability")?.multiArrayValue?[0].floatValue ?? 1
    } catch {
      return 1  // can't tell: treat a long pause as the end, as before
    }
  }
}

struct VoiceError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}
