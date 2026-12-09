import FluidAudio
import Foundation

/// `--transcribe <file>`: the words in a recording (a voice note from the phone), then exit.
/// Only the speech model is needed (downloaded once, about 0.6 GB; progress shows as usual).
///   stdout: progress {what, fraction} · transcript {text, seconds, ms} · error {message, fatal}
enum Transcribe {
  static func run(_ file: URL, models: ModelPaths) async -> Int32 {
    let started = Date()
    do {
      try FileManager.default.createDirectory(at: models.root, withIntermediateDirectories: true)
      let loaded = try await AsrModels.downloadAndLoad(
        to: models.asr, version: .ultra,
        progressHandler: { p in
          Output.emit("progress", ["what": "words", "fraction": (p.fractionCompleted * 100).rounded() / 100])
        })
      let asr = AsrManager(config: .default)
      try await asr.loadModels(loaded)

      var audio: [Float]
      do {
        audio = try AudioConverter().resampleAudioFile(file)
      } catch {
        Output.log("couldn't read \(file.lastPathComponent): \(error)")
        throw VoiceError("this kind of recording can't be read on this Mac")
      }
      let seconds = Double(audio.count) / 16_000
      // Parakeet needs at least a second of audio; pad a short "yes" with quiet.
      if audio.count < 16_000 { audio += [Float](repeating: 0, count: 16_000 - audio.count) }
      var decoder = try TdtDecoderState(decoderLayers: 2)
      let text = try await asr.transcribe(audio, decoderState: &decoder).text
        .trimmingCharacters(in: .whitespacesAndNewlines)
      Output.emit(
        "transcript",
        ["text": text, "seconds": Int(seconds.rounded()), "ms": milliseconds(since: started)])
      return 0
    } catch {
      Output.error("\(error)", fatal: true)
      return 1
    }
  }
}
