import Foundation

/// One JSON object per line on stdout, from any thread.
enum Output {
  private static let lock = NSLock()
  private static let started = Date()

  static func emit(_ type: String, _ fields: [String: Any] = [:]) {
    var object = fields
    object["type"] = type
    object["t"] = milliseconds(since: started)
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes])
    else { return }
    lock.lock()
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0A]))
    lock.unlock()
  }

  static func error(_ message: String, fatal: Bool = false) {
    emit("error", ["message": message, "fatal": fatal])
  }

  /// Diagnostics go to stderr (the app keeps them in its log), never into the protocol.
  static func log(_ message: String) {
    FileHandle.standardError.write(Data("[\(milliseconds(since: started))] \(message)\n".utf8))
  }
}

func milliseconds(since start: Date) -> Int { Int(Date().timeIntervalSince(start) * 1000) }
