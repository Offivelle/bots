import AVFoundation
import FluidAudio
import Foundation

/// Speaking the agents' replies, one sentence at a time, in a natural voice (Kokoro): the next
/// sentence is made while this one plays. Played through the hearing engine, so echo cancelling
/// takes it out of what the microphone hears.
actor Speaking {
  private struct Line {
    let id: String
    let text: String
    let voice: String?
    let speed: Float
  }

  private let tts: KokoroAneManager
  private let player: AVAudioPlayerNode
  private var queue: [Line] = []
  private var making = false
  /// Sentences handed to the player, oldest first.
  private var playing: [String] = []
  /// Bumped by hush(): anything from before is dropped.
  private var generation = 0
  private var lastSound = Date.distantPast
  /// What was said lately (to recognise it if the microphone hears it back).
  private var said: [(at: Date, words: [String])] = []

  init(tts: KokoroAneManager, player: AVAudioPlayerNode) {
    self.tts = tts
    self.player = player
  }

  func say(id: String, text: String, voice: String?, speed: Float) {
    queue.append(Line(id: id, text: text, voice: voice, speed: speed))
    if !making {
      making = true
      Task { await self.make() }
    }
  }

  func isTalking() -> Bool { !playing.isEmpty }

  /// Stop now and forget what was queued.
  func hush() {
    generation += 1
    queue.removeAll()
    playing.removeAll()
    player.stop()
    player.play()
  }

  /// Did the microphone just hear an agent's own words (echo cancelling missed some)?
  func isEcho(_ text: String) -> Bool {
    let heard = Self.words(text)
    guard heard.count >= 2 else { return false }
    let recent = Set(said.filter { Date().timeIntervalSince($0.at) < 20 }.flatMap(\.words))
    let shared = heard.filter { recent.contains($0) }.count
    return Double(shared) / Double(heard.count) >= 0.7
  }

  private func make() async {
    while !queue.isEmpty {
      let line = queue.removeFirst()
      let gen = generation
      do {
        let made = Date()
        let result = try await tts.synthesizeDetailed(text: line.text, voice: line.voice, speed: line.speed)
        Output.log("voice: \(line.text.count) characters in \(milliseconds(since: made)) ms")
        guard gen == generation, !result.samples.isEmpty else { continue }
        var samples = result.samples
        // Echo cancelling needs about 200 ms to settle when a voice starts: fade in.
        if playing.isEmpty && Date().timeIntervalSince(lastSound) > 1 {
          let ramp = min(samples.count, 4_800)
          for i in 0..<ramp { samples[i] *= Float(i) / Float(ramp) }
        }
        guard let buffer = Self.buffer(samples) else { continue }
        if playing.isEmpty { Output.emit("say", ["id": line.id, "state": "start"]) }
        playing.append(line.id)
        said.append((Date(), Self.words(line.text)))
        if said.count > 12 { said.removeFirst() }
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in
          Task { await self.played(line.id, gen) }
        }
      } catch {
        Output.error("Couldn't say that: \(error)")
      }
    }
    making = false
    if playing.isEmpty { Output.emit("idle") }
  }

  private func played(_ id: String, _ gen: Int) {
    guard gen == generation, let i = playing.firstIndex(of: id) else { return }
    playing.remove(at: i)
    lastSound = Date()
    Output.emit("say", ["id": id, "state": "end"])
    if let next = playing.first {
      Output.emit("say", ["id": next, "state": "start"])
    } else if queue.isEmpty && !making {
      Output.emit("idle")
    }
  }

  private static func buffer(_ samples: [Float]) -> AVAudioPCMBuffer? {
    guard
      let buffer = AVAudioPCMBuffer(pcmFormat: Audio.voiceFormat, frameCapacity: AVAudioFrameCount(samples.count))
    else { return nil }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { src in
      buffer.floatChannelData![0].update(from: src.baseAddress!, count: samples.count)
    }
    return buffer
  }

  private static func words(_ text: String) -> [String] {
    text.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 1 }
  }
}
