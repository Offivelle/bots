// offivelle-speech — on-device speech to text for Offivelle's voice conversations (Speak).
//
// Listens to the microphone with Apple's speech recognizer (on this Mac when the language allows,
// so what you say never leaves it), and prints one JSON object per line:
//   {"type":"ready"}                 listening
//   {"type":"partial","text":"…"}    what was heard so far
//   {"type":"final","text":"…"}      the speaker paused: this is what they said (then it exits)
//   {"type":"error","message":"…"}   could not listen (then it exits)
// Reading "stop" on stdin ends listening early. Arguments: [language, e.g. en-US]
//
// Built by apps/desktop/scripts/bundle.ts with its own Info.plist (the macOS privacy prompts need
// the reasons in it). The Mac app starts one per thing said (apps/desktop/src/main.ts).

import AVFoundation
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)

func emit(_ object: [String: String]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object),
    let line = String(data: data, encoding: .utf8)
  else { return }
  print(line)
  fflush(stdout)
}

func fail(_ message: String, code: Int32 = 1) -> Never {
  emit(["type": "error", "message": message])
  exit(code)
}

let language = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : Locale.current.identifier
/// How long a pause ends what someone says.
let pause: TimeInterval = 1.3
/// Nobody speaks at all: stop after this long.
let quietLimit: TimeInterval = 20

final class Listener {
  let recognizer: SFSpeechRecognizer
  let request = SFSpeechAudioBufferRecognitionRequest()
  let engine = AVAudioEngine()
  var task: SFSpeechRecognitionTask?
  var heard = ""
  var silence: Timer?
  var finished = false

  init(recognizer: SFSpeechRecognizer) {
    self.recognizer = recognizer
  }

  func start() {
    request.shouldReportPartialResults = true
    if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
    if #available(macOS 13, *) { request.addsPunctuation = true }

    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.channelCount > 0 else { fail("No microphone found.") }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
      self?.request.append(buffer)
    }
    engine.prepare()
    do { try engine.start() } catch { fail("The microphone could not start: \(error.localizedDescription)") }

    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      guard let self else { return }
      if let result {
        self.heard = result.bestTranscription.formattedString
        if result.isFinal { return self.finish() }
        emit(["type": "partial", "text": self.heard])
        self.waitForPause(pause)
      } else if error != nil {
        self.finish()
      }
    }
    emit(["type": "ready"])
    waitForPause(quietLimit)
  }

  /// Ends the utterance when nothing new is heard for `seconds`.
  func waitForPause(_ seconds: TimeInterval) {
    DispatchQueue.main.async {
      self.silence?.invalidate()
      self.silence = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { _ in self.stop() }
    }
  }

  /// No more audio: the recognizer gives its final words, then `finish`.
  func stop() {
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    request.endAudio()
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.finish() }
  }

  func finish() {
    if finished { return }
    finished = true
    emit(["type": "final", "text": heard])
    exit(0)
  }
}

var listener: Listener?

// "stop" on stdin (or stdin closing: the app quit) ends listening.
DispatchQueue.global().async {
  while let line = readLine() {
    if line.trimmingCharacters(in: .whitespaces) == "stop" { DispatchQueue.main.async { listener?.stop() } }
  }
  DispatchQueue.main.async {
    if let listener { listener.stop() } else { exit(0) }
  }
}

SFSpeechRecognizer.requestAuthorization { status in
  DispatchQueue.main.async {
    guard status == .authorized else {
      fail(
        "Speech recognition is off for Offivelle — turn it on in System Settings → Privacy & Security → Speech Recognition.",
        code: 2)
    }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)) ?? SFSpeechRecognizer(),
      recognizer.isAvailable
    else { fail("Speech recognition isn't available for \(language) right now.", code: 3) }
    let l = Listener(recognizer: recognizer)
    listener = l
    l.start()
  }
}

RunLoop.main.run()
