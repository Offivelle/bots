import AVFoundation
import Foundation

/// One audio engine for hearing and speaking. Apple's voice processing (echo cancelling) only
/// removes what this same engine plays, so the agents' voices are played here too: the owner can
/// talk over an agent and be heard. The microphone arrives as 16 kHz mono; the voices go out at
/// 24 kHz mono.
final class Audio {
  /// 16 kHz mono samples from the microphone (or the test file), on an audio thread.
  var onSamples: (([Float]) -> Void)?

  let engine = AVAudioEngine()
  let player = AVAudioPlayerNode()
  static let voiceFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: 24_000, channels: 1, interleaved: false)!
  private static let hearingFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!

  private let inputFile: URL?
  private let mute: Bool
  /// Hearing the real microphone (not a test file).
  var usesMicrophone: Bool { inputFile == nil }
  private var converter: AVAudioConverter?
  private var changeObserver: NSObjectProtocol?
  private var filePump: Thread?

  init(inputFile: URL?, mute: Bool) {
    self.inputFile = inputFile
    self.mute = mute
  }

  func start() throws {
    try configure()
    // Plugging in headphones or AirPods rebuilds the audio route: set everything up again.
    changeObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
    ) { [weak self] _ in
      guard let self else { return }
      Output.log("audio devices changed: restarting")
      self.engine.stop()
      self.engine.inputNode.removeTap(onBus: 0)
      do { try self.configure() } catch { Output.error("The microphone stopped: \(error)") }
    }
    if let inputFile { try pumpFile(inputFile) }
  }

  func stop() {
    if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
    filePump?.cancel()
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
  }

  private func configure() throws {
    if inputFile == nil {
      let input = engine.inputNode
      // Echo cancelling: must be switched on while the engine is stopped.
      if !input.isVoiceProcessingEnabled { try input.setVoiceProcessingEnabled(true) }
      // Don't turn the owner's music down more than necessary while listening.
      input.voiceProcessingOtherAudioDuckingConfiguration = .init(
        enableAdvancedDucking: true, duckingLevel: .min)
      // With voice processing on, the input reports several channels; asking the tap for mono at
      // the node's own rate lets the engine mix down correctly (converting by hand gives silence).
      let rate = input.outputFormat(forBus: 0).sampleRate
      let tapFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!
      converter = AVAudioConverter(from: tapFormat, to: Self.hearingFormat)
      input.installTap(onBus: 0, bufferSize: 2048, format: tapFormat) { [weak self] buffer, _ in
        self?.hear(buffer)
      }
    }
    if player.engine == nil { engine.attach(player) }
    engine.connect(player, to: engine.mainMixerNode, format: Self.voiceFormat)
    engine.mainMixerNode.outputVolume = mute ? 0 : 1
    engine.prepare()
    try engine.start()
    player.play()
  }

  private func hear(_ buffer: AVAudioPCMBuffer) {
    guard let converter else { return }
    let ratio = Self.hearingFormat.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 64)
    guard let out = AVAudioPCMBuffer(pcmFormat: Self.hearingFormat, frameCapacity: capacity) else { return }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given {
        status.pointee = .noDataNow
        return nil
      }
      given = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, let channel = out.floatChannelData, out.frameLength > 0 else { return }
    onSamples?(Array(UnsafeBufferPointer(start: channel[0], count: Int(out.frameLength))))
  }

  /// Test input: the file's audio, delivered at the pace it would be spoken, then silence.
  private func pumpFile(_ url: URL) throws {
    let file = try AVAudioFile(forReading: url)
    guard
      let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))
    else { throw VoiceError("can't read \(url.path)") }
    try file.read(into: buffer)
    let converter = AVAudioConverter(
      from: AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: file.processingFormat.sampleRate, channels: 1,
        interleaved: false)!, to: Self.hearingFormat)
    let mono = AVAudioPCMBuffer(
      pcmFormat: AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: file.processingFormat.sampleRate, channels: 1,
        interleaved: false)!, frameCapacity: buffer.frameLength)!
    mono.frameLength = buffer.frameLength
    let channels = Int(buffer.format.channelCount)
    for i in 0..<Int(buffer.frameLength) {
      var sum: Float = 0
      for c in 0..<channels { sum += buffer.floatChannelData![c][i] }
      mono.floatChannelData![0][i] = sum / Float(channels)
    }
    self.converter = converter
    var samples: [Float] = []
    let out = AVAudioPCMBuffer(
      pcmFormat: Self.hearingFormat,
      frameCapacity: AVAudioFrameCount(Double(mono.frameLength) * 16_000 / mono.format.sampleRate + 64))!
    var given = false
    converter?.convert(to: out, error: nil) { _, status in
      if given {
        status.pointee = .endOfStream
        return nil
      }
      given = true
      status.pointee = .haveData
      return mono
    }
    samples = Array(UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength)))
    // 1 s of quiet first, the speech, then quiet for as long as the test runs.
    let lead = [Float](repeating: 0, count: 16_000)
    let thread = Thread { [weak self] in
      let chunk = 1_600  // 100 ms
      var all = lead + samples
      var at = 0
      while !Thread.current.isCancelled {
        if at + chunk > all.count { all += [Float](repeating: 0, count: chunk * 10) }
        self?.onSamples?(Array(all[at..<(at + chunk)]))
        at += chunk
        Thread.sleep(forTimeInterval: 0.1)
      }
    }
    filePump = thread
    thread.start()
  }
}
