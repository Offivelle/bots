import FluidAudio
import Foundation

/// Hearing the owner: voice activity (Silero) finds speech; live words come from re-reading the
/// growing sentence (Parakeet) about every 0.6 s; when they pause, Smart Turn decides whether the
/// thought is finished (or a 2 s pause settles it); then the final words go out. If they start
/// talking while an agent speaks, the agent stops (barge-in) and the owner is heard as usual.
actor Hearing {
  private static let rate = 16_000
  private static let chunk = VadManager.chunkSize  // 4096 samples = 256 ms
  /// Kept before speech begins, so the first syllable isn't cut.
  private static let lead = rate * 3 / 10
  /// Talking this long over an agent stops the agent.
  private static let bargeIn = rate / 2
  /// Live words at most this often while the owner speaks.
  private static let partialEvery = rate * 6 / 10
  /// A pause this long ends the turn even when Smart Turn isn't sure.
  private static let longPause = rate * 2
  /// One thought is at most this long (it is sent, and listening goes on).
  private static let longest = rate * 28

  private let vad: VadManager
  private let asr: AsrManager
  private let turn: SmartTurn
  private let speaking: Speaking?
  private let segmentation = VadSegmentationConfig(
    minSpeechDuration: 0.15, minSilenceDuration: 0.45, maxSpeechDuration: 60, speechPadding: 0.1)
  private var vadState: VadStreamState

  private var listening = false
  /// Recent audio; `recentStart` is the absolute index of its first sample.
  private var recent: [Float] = []
  private var recentStart = 0
  private var pending: [Float] = []
  /// Samples given to voice activity detection so far.
  private var heard = 0

  /// Where the current thought began, while there is one.
  private var thoughtStart: Int?
  private var talking = false
  private var stretchStart = 0
  private var pausedAt: Int?
  private var turnChecked = false
  private var lastPartialAt = 0
  private var lastPartial = ""
  private var bargedIn = false

  init(vad: VadManager, asr: AsrManager, turn: SmartTurn, speaking: Speaking?) async {
    self.vad = vad
    self.asr = asr
    self.turn = turn
    self.speaking = speaking
    vadState = await vad.makeStreamState()
  }

  func setListening(_ on: Bool) {
    listening = on
    if !on { reset() }
  }

  func feed(_ samples: [Float]) async {
    recent += samples
    pending += samples
    while pending.count >= Self.chunk {
      let chunk = Array(pending.prefix(Self.chunk))
      pending.removeFirst(Self.chunk)
      let chunkStart = heard
      heard += Self.chunk
      await step(chunk, chunkStart: chunkStart)
    }
    trim()
  }

  private func step(_ chunk: [Float], chunkStart: Int) async {
    let stepStart = Date()
    defer {
      let ms = milliseconds(since: stepStart)
      if ms > 150 { Output.log("slow step: \(ms) ms") }
    }
    guard
      let result = try? await vad.processStreamingChunk(
        chunk, state: vadState, config: segmentation, returnSeconds: true, timeResolution: 2)
    else { return }
    vadState = result.state
    if let event = result.event {
      let at = event.time.map { Int($0 * Double(Self.rate)) } ?? chunkStart
      switch event.kind {
      case .speechStart:
        talking = true
        stretchStart = at
        pausedAt = nil
        turnChecked = false
        if thoughtStart == nil {
          thoughtStart = max(recentStart, at - Self.lead)
          if listening { Output.emit("speech", ["state": "start"]) }
        }
      case .speechEnd:
        talking = false
        pausedAt = min(at, heard)
        if listening { Output.emit("speech", ["state": "end"]) }
      }
    }
    guard listening, let start = thoughtStart else { return }

    if talking {
      // Talking over an agent: the agent stops, and the owner is heard as usual.
      if !bargedIn, heard - stretchStart >= Self.bargeIn, let speaking, await speaking.isTalking() {
        bargedIn = true
        await speaking.hush()
        Output.emit("bargein")
      }
      if heard - start >= Self.longest {
        await finish(end: heard)
      } else if heard - lastPartialAt >= Self.partialEvery {
        lastPartialAt = heard
        let text = await words(from: start, to: heard)
        if !text.isEmpty && text != lastPartial {
          lastPartial = text
          Output.emit("partial", ["text": text])
        }
      }
    } else if let paused = pausedAt {
      if !turnChecked {
        // Finished, or just thinking? Smart Turn listens to how the sentence ended.
        turnChecked = true
        let asked = Date()
        let done = turn.probability(slice(from: max(start, heard - SmartTurn.window), to: heard))
        Output.log("turn: p=\(done) in \(milliseconds(since: asked)) ms")
        if done >= 0.5 {
          await finish(end: paused)
          return
        }
      }
      if heard - paused >= Self.longPause { await finish(end: paused) }
    }
  }

  private func finish(end: Int) async {
    guard let start = thoughtStart else { return }
    let began = Date()
    let text = await words(from: start, to: min(heard, end + Self.rate / 10))
    let endpointMs = (heard - end) * 1000 / Self.rate
    reset()
    guard !text.isEmpty else { return }
    if let speaking, await speaking.isEcho(text) {
      Output.log("dropped as echo: \(text)")
      return
    }
    Output.emit("final", ["text": text, "endpointMs": endpointMs, "asrMs": milliseconds(since: began)])
  }

  private func reset() {
    thoughtStart = nil
    pausedAt = nil
    turnChecked = false
    lastPartial = ""
    lastPartialAt = 0
    bargedIn = false
  }

  private func words(from start: Int, to end: Int) async -> String {
    let audio = Array(slice(from: start, to: end))
    // Parakeet needs at least a second of audio; pad short answers ("yes") with quiet.
    let padded = audio.count < Self.rate ? audio + [Float](repeating: 0, count: Self.rate - audio.count) : audio
    do {
      var decoder = try TdtDecoderState(decoderLayers: 2)
      return try await asr.transcribe(padded, decoderState: &decoder).text
        .trimmingCharacters(in: .whitespacesAndNewlines)
    } catch {
      Output.log("couldn't read the words: \(error)")
      return ""
    }
  }

  private func slice(from start: Int, to end: Int) -> ArraySlice<Float> {
    let a = max(0, start - recentStart)
    let b = min(recent.count, max(a, end - recentStart))
    return recent[a..<b]
  }

  /// Keep 10 s (or the whole current thought).
  private func trim() {
    let keepFrom = min(thoughtStart ?? Int.max, heard - Self.rate * 10)
    let drop = keepFrom - recentStart
    if drop > Self.rate * 5 {
      recent.removeFirst(drop)
      recentStart += drop
    }
  }
}
