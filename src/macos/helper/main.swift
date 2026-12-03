import AppKit
import Foundation

final class NotificationDelegate: NSObject, NSUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: NSUserNotificationCenter,
                                shouldPresent notification: NSUserNotification) -> Bool {
        return true
    }
}

struct Options {
    var title = "DeepSeek Harness"
    var subtitle: String?
    var message = ""
    var hasMessage = false
    var sound: String?
    var icon: String?
    var sender = "com.apple.ScriptEditor2"
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(("dsh-attentive-notify: " + message + "\n").data(using: .utf8)!)
    exit(2)
}

func parseOptions(_ args: [String]) -> Options {
    var options = Options()
    var index = 0
    while index < args.count {
        let key = args[index]
        let value = index + 1 < args.count ? args[index + 1] : nil
        switch key {
        case "--title":
            if let value { options.title = value; index += 1 }
        case "--subtitle":
            options.subtitle = value
            index += 1
        case "--message":
            if let value {
                options.message = value
                options.hasMessage = true
                index += 1
            }
        case "--sound":
            options.sound = value
            index += 1
        case "--icon":
            options.icon = value
            index += 1
        case "--sender":
            if let value { options.sender = value; index += 1 }
        default:
            break
        }
        index += 1
    }
    return options
}

let options = parseOptions(Array(CommandLine.arguments.dropFirst()))
// The flag is required, the value may be empty: a turn can legitimately have
// no body text, and Notification Center renders a title-only banner fine.
if !options.hasMessage { fail("--message is required") }

_ = InstallFakeBundleIdentifierHook(options.sender)

let delegate = NotificationDelegate()
let center = NSUserNotificationCenter.default
center.delegate = delegate

let notification = NSUserNotification()
notification.title = options.title
if let subtitle = options.subtitle { notification.subtitle = subtitle }
notification.informativeText = options.message
notification.identifier = UUID().uuidString

if let sound = options.sound, !sound.isEmpty {
    notification.soundName = sound
}
if let icon = options.icon, !icon.isEmpty, let image = NSImage(contentsOfFile: icon) {
    notification.setValue(image, forKey: "_identityImage")
    notification.setValue(false, forKey: "_identityImageHasBorder")
}
center.deliver(notification)

// Give usernoted a moment to take the notification, then exit; the delivered
// notification stays in Notification Center after this process ends.
DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
    exit(0)
}
RunLoop.main.run()
