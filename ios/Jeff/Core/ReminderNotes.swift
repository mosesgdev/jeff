// A reminder on a message also rings on this iPhone: a local notification at the due time (no push server
// needed). The server keeps the reminder itself; it shows in the Eingang when due, on every device.
import UserNotifications

enum ReminderNotes {
  /// Schedule (or with nil cancel) the notification for one reminder id ("buzz:<msg>").
  static func set(id: String, at: Date?, title: String, body: String) async {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [id])
    guard let at, at > .now else { return }
    guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
    let c = UNMutableNotificationContent()
    c.title = title
    c.body = body
    c.sound = .default
    let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: at)
    try? await center.add(UNNotificationRequest(identifier: id, content: c, trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
  }
}
