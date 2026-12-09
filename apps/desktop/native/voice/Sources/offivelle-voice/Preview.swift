import AVFoundation
import FluidAudio
import Foundation

/// `--say <text> --voice <id>`: one sentence aloud in a natural voice, then exit (choosing an
/// agent's voice: "Hear it"). No microphone. The voice model downloads the first time (about 80 MB).
///   stdout: progress {what, fraction} · said {ms} · error {message, fatal}
enum Preview {
  static func run(_ text: String, voice: String, models: ModelPaths) async -> Int32 {
    let started = Date()
    let os = ProcessInfo.processInfo.operatingSystemVersion
    if os.majorVersion == 26 && (os.minorVersion == 4 || os.minorVersion == 5) {
      Output.error("Natural voices need macOS 26.6 or newer.", fatal: true)
      return 1
    }
    do {
      Output.emit("progress", ["what": "voices", "fraction": 0])
      let tts = KokoroAneManager(defaultVoice: voice, directory: models.kokoro)
      try await tts.initialize(preloadVoices: [voice])
      Output.emit("progress", ["what": "voices", "fraction": 1])
      let samples = try await tts.synthesizeDetailed(text: text, voice: voice, speed: 1).samples
      guard
        let buffer = AVAudioPCMBuffer(
          pcmFormat: Audio.voiceFormat, frameCapacity: AVAudioFrameCount(samples.count))
      else { throw VoiceError("couldn't make the sound") }
      buffer.frameLength = AVAudioFrameCount(samples.count)
      samples.withUnsafeBufferPointer { src in
        buffer.floatChannelData![0].update(from: src.baseAddress!, count: samples.count)
      }

      let engine = AVAudioEngine()
      let player = AVAudioPlayerNode()
      engine.attach(player)
      engine.connect(player, to: engine.mainMixerNode, format: Audio.voiceFormat)
      try engine.start()
      player.play()
      await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in done.resume() }
      }
      engine.stop()
      Output.emit("said", ["ms": milliseconds(since: started)])
      return 0
    } catch {
      Output.error("\(error)", fatal: true)
      return 1
    }
  }
}
