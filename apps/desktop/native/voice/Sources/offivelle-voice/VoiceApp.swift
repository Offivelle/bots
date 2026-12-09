import AVFoundation
import FluidAudio
import Foundation

/// Runs the commands in the order they arrive, and the microphone's audio in order too.
final class VoiceApp {
  private let audio: Audio
  private let defaultModels: URL?
  private var hearing: Hearing?
  private var speaking: Speaking?
  private var listenWhenReady = false
  private let commands: AsyncStream<[String: Any]>.Continuation
  private let sound: AsyncStream<[Float]>.Continuation

  init(inputFile: URL?, mute: Bool, modelsDir: URL?) {
    audio = Audio(inputFile: inputFile, mute: mute)
    defaultModels = modelsDir
    let (commandStream, commands) = AsyncStream.makeStream(of: [String: Any].self)
    let (soundStream, sound) = AsyncStream.makeStream(of: [Float].self, bufferingPolicy: .bufferingNewest(400))
    self.commands = commands
    self.sound = sound
    audio.onSamples = { sound.yield($0) }
    Task {
      for await command in commandStream { await self.run(command) }
    }
    Task {
      for await samples in soundStream { await self.hearing?.feed(samples) }
    }
  }

  func handle(_ command: [String: Any]) {
    if command["cmd"] as? String == "quit" {
      audio.stop()
      exit(0)
    }
    commands.yield(command)
  }

  private func run(_ command: [String: Any]) async {
    switch command["cmd"] as? String {
    case "prepare":
      await prepare(command)
    case "listen":
      listenWhenReady = true
      await hearing?.setListening(true)
    case "pause":
      listenWhenReady = false
      await hearing?.setListening(false)
    case "say":
      guard let text = command["text"] as? String, !text.isEmpty else { return }
      let id = command["id"] as? String ?? UUID().uuidString
      guard let speaking else {
        Output.emit("say", ["id": id, "state": "end", "skipped": true])
        return
      }
      let speed = (command["speed"] as? NSNumber)?.floatValue ?? 1.0
      await speaking.say(id: id, text: text, voice: command["voice"] as? String, speed: speed)
    case "hush":
      await speaking?.hush()
    default:
      break
    }
  }

  private func prepare(_ command: [String: Any]) async {
    guard hearing == nil else {
      Output.emit("ready", ["loadMs": 0, "voices": speaking != nil])
      return
    }
    let began = Date()
    let dir =
      (command["dir"] as? String).map { URL(fileURLWithPath: ($0 as NSString).expandingTildeInPath) }
      ?? defaultModels
      ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".offivelle/models/voice")
    let voices = (command["voices"] as? [String]) ?? ["af_heart"]
    do {
      let models = try await Models.prepare(ModelPaths(root: dir), voices: voices)
      let speaking = models.tts.map { Speaking(tts: $0, player: audio.player) }
      self.speaking = speaking
      hearing = await Hearing(vad: models.vad, asr: models.asr, turn: models.turn, speaking: speaking)
      let allowed = audio.usesMicrophone ? await microphoneAllowed() : true
      guard allowed else {
        Output.error(
          "Microphone access is off for Offivelle — turn it on in System Settings → Privacy & Security → Microphone.",
          fatal: true)
        return
      }
      try audio.start()
      if listenWhenReady { await hearing?.setListening(true) }
      Output.emit("ready", ["loadMs": milliseconds(since: began), "voices": speaking != nil])
    } catch {
      Output.error("The voice couldn't start: \(error)", fatal: true)
    }
  }

  private func microphoneAllowed() async -> Bool {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return true
    case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
    default: return false
    }
  }
}
