import SwiftUI
import WidgetKit

@main
struct PrivacyNotesWidgetBundle: WidgetBundle {
    var body: some Widget {
        ActionWidget(.captureBar)
        ActionWidget(.quickPad)
        ActionWidget(.note)
        ActionWidget(.voice)
        ActionWidget(.task)
        ContentWidget(.streakMood)
        ContentWidget(.tasks)
        ContentWidget(.pinnedNote)
        if #available(iOS 18.0, *) { BlindDropControl() }
    }
}

private struct ActionEntry: TimelineEntry { let date = Date() }

// Lock Screen actions must render even when Class A files are unavailable.
private struct ActionProvider: TimelineProvider {
    func placeholder(in context: Context) -> ActionEntry { ActionEntry() }
    func getSnapshot(in context: Context, completion: @escaping (ActionEntry) -> Void) { completion(ActionEntry()) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ActionEntry>) -> Void) {
        completion(Timeline(entries: [ActionEntry()], policy: .never))
    }
}

private struct ActionWidget: Widget {
    enum Surface: String {
        case captureBar = "captureBarName", quickPad = "quickPadName", note = "lockNoteName"
        case voice = "lockVoiceName", task = "lockTaskName"
    }
    let surface: Surface
    init() { surface = .captureBar }
    init(_ surface: Surface) { self.surface = surface }

    private var family: WidgetFamily {
        switch surface {
        case .captureBar: return .systemMedium
        case .quickPad: return .systemSmall
        case .note, .voice: return .accessoryCircular
        case .task: return .accessoryRectangular
        }
    }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.privacynotes.widget." + surface.rawValue, provider: ActionProvider()) { _ in
            ActionView(surface: surface)
                .buttonStyle(.plain)
                .containerBackground(.background, for: .widget)
                .unredacted()
        }
        .configurationDisplayName(Text(LocalizedStringKey(surface.rawValue)))
        .supportedFamilies([family])
    }
}

private struct ActionView: View {
    let surface: ActionWidget.Surface

    private func tile(_ action: WidgetAction, _ icon: String) -> some View {
        Button(intent: OpenPrivacyNotesIntent(action)) {
            VStack(spacing: 4) {
                Image(systemName: icon).font(.title3).foregroundStyle(.tint)
                Text(LocalizedStringKey("action" + action.rawValue.capitalized)).font(.caption.weight(.medium))
                    .lineLimit(1).minimumScaleFactor(0.65)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 12))
        }
    }

    var body: some View {
        switch surface {
        case .captureBar:
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Button(intent: OpenPrivacyNotesIntent(.search)) {
                        Label("searchPlaceholder", systemImage: "magnifyingglass")
                            .font(.subheadline).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 12).padding(.vertical, 10)
                            .background(.quaternary.opacity(0.6), in: Capsule())
                    }
                    Button(intent: OpenPrivacyNotesIntent(.blindDrop)) {
                        Label("blindDropTitle", systemImage: "tray.and.arrow.down.fill").labelStyle(.iconOnly)
                            .frame(width: 40, height: 40).background(.tint, in: Circle()).foregroundStyle(.white)
                    }
                }
                HStack(spacing: 8) {
                    tile(.note, "square.and.pencil")
                    tile(.task, "checkmark.circle")
                    tile(.journal, "book")
                    tile(.voice, "mic")
                }
            }
        case .quickPad:
            VStack(spacing: 8) {
                HStack(spacing: 8) { tile(.note, "square.and.pencil"); tile(.task, "checkmark.circle") }
                HStack(spacing: 8) { tile(.journal, "book"); tile(.voice, "mic") }
            }
        case .note, .voice:
            Button(intent: OpenPrivacyNotesIntent(surface == .note ? .note : .voice)) {
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: surface == .note ? "square.and.pencil" : "mic.fill").font(.title2)
                }.accessibilityLabel(Text(LocalizedStringKey(surface.rawValue)))
            }
        case .task:
            Button(intent: OpenPrivacyNotesIntent(.task)) {
                Label("lockTaskName", systemImage: "plus.circle.fill").font(.headline)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }
}

private struct ContentEntry: TimelineEntry {
    let date: Date
    let state: WidgetStore.State
}

private struct ContentProvider: TimelineProvider {
    func placeholder(in context: Context) -> ContentEntry { ContentEntry(date: Date(), state: .locked) }
    func getSnapshot(in context: Context, completion: @escaping (ContentEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : entry(Date()))
    }

    private func entry(_ date: Date) -> ContentEntry {
        ContentEntry(date: date, state: (try? WidgetStore().readState(now: date)) ?? .locked)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ContentEntry>) -> Void) {
        let now = Date()
        let current = entry(now)
        guard case .ready = current.state, let midnight = Calendar.current.dateInterval(of: .day, for: now)?.end else {
            completion(Timeline(entries: [current], policy: .after(now.addingTimeInterval(15 * 60))))
            return
        }
        completion(Timeline(entries: [current, entry(midnight)], policy: .after(midnight)))
    }
}

private struct ContentWidget: Widget {
    enum Surface: String {
        case streakMood = "streakMoodName", tasks = "tasksName", pinnedNote = "pinnedNoteName"
    }
    let surface: Surface
    init() { surface = .streakMood }
    init(_ surface: Surface) { self.surface = surface }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.privacynotes.widget." + surface.rawValue, provider: ContentProvider()) { entry in
            ContentView(surface: surface, state: entry.state)
                .buttonStyle(.plain)
                .privacySensitive()
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName(Text(LocalizedStringKey(surface.rawValue)))
        .supportedFamilies(surface == .tasks ? [.systemMedium, .systemLarge] : [.systemSmall, .systemMedium])
    }
}

private struct ContentView: View {
    @Environment(\.widgetFamily) private var family
    let surface: ContentWidget.Surface
    let state: WidgetStore.State

    private var locked: some View { Label("stateLocked", systemImage: "lock.shield.fill") }

    @ViewBuilder var body: some View {
        switch state {
        case .signIn: Label("stateSignIn", systemImage: "person.crop.circle")
        case .disabled: Label("stateEnable", systemImage: "gearshape")
        case .locked: locked
        case let .ready(view, full):
            switch surface {
            case .pinnedNote:
                if let note = view.pinnedNote {
                    Button(intent: OpenPrivacyNotesIntent(.openNote, noteId: note.id, contentEpoch: view.contentEpoch)) {
                        VStack(alignment: .leading, spacing: 7) {
                            Label { Text(verbatim: note.title).lineLimit(2) } icon: {
                                Image(systemName: "pin.fill").foregroundStyle(.tint)
                            }.font(.headline)
                            Text(verbatim: note.excerpt).font(.subheadline).foregroundStyle(.secondary)
                        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    }
                } else { Label("pinnedNoteEmptyWidget", systemImage: "pin") }
            case .tasks:
                if let rows = view.tasks {
                    VStack(alignment: .leading, spacing: 5) {
                        Label("tasksName", systemImage: "checklist").font(.headline)
                        if full { Text("blindDropQueueFull").font(.caption) }
                        if rows.isEmpty { Text("tasksEmpty").font(.subheadline).foregroundStyle(.secondary) }
                        ForEach(Array(rows.prefix(family == .systemLarge ? 8 : 3).enumerated()), id: \.offset) { _, row in
                            taskRow(row, view, full: full)
                        }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                } else { locked }
            case .streakMood:
                if let streak = view.streak {
                    mood(streak, view, full: full)
                } else { locked }
            }
        }
    }

    @ViewBuilder
    private func taskRow(_ row: WidgetSnapshot.TaskRow, _ view: WidgetSnapshot, full: Bool) -> some View {
        let label = HStack {
            Image(systemName: row.done ? "checkmark.circle.fill" : row.canQuickComplete ? "circle" : "arrow.up.right")
                .foregroundStyle(.tint)
            Text(verbatim: row.title).strikethrough(row.done).frame(maxWidth: .infinity, alignment: .leading)
            if let due = row.dueLabel {
                Text(verbatim: due).font(.caption).foregroundStyle(row.overdue ? Color.red : .secondary)
            }
        }.font(.subheadline).lineLimit(1).frame(minHeight: 24)
        if row.done { label.opacity(0.5) }
        else if row.canQuickComplete && !full { Button(intent: ToggleTaskIntent(row, view)) { label } }
        else { Button(intent: OpenPrivacyNotesIntent(.openNote, noteId: row.noteId ?? row.id, contentEpoch: view.contentEpoch)) { label } }
    }

    private func moodColor(_ value: Int) -> Color {
        let palette = [0xe03131, 0xe8590c, 0xf08c00, 0x2f9e44, 0x1971c2]
        let rgb = palette[max(0, min(4, (value - 1) / 2))]
        return Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }

    private func weekdayInitials(endingOn day: String) -> [String] {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .current
        let base = parts.count == 3
            ? cal.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)) ?? Date()
            : Date()
        let symbols = Calendar.current.veryShortWeekdaySymbols
        return (-6...0).map { offset in
            let date = cal.date(byAdding: .day, value: offset, to: base) ?? base
            let idx = max(0, min(symbols.count - 1, cal.component(.weekday, from: date) - 1))
            return symbols[idx]
        }
    }

    private func mood(_ streak: WidgetSnapshot.Streak, _ view: WidgetSnapshot, full: Bool) -> some View {
        let initials = weekdayInitials(endingOn: view.day)
        let barHeight: CGFloat = family == .systemSmall ? 32 : 38
        return VStack(alignment: .leading, spacing: 5) {
            Button(intent: OpenPrivacyNotesIntent(.checkIn)) {
                HStack(spacing: 4) {
                    Image(systemName: "flame.fill").foregroundStyle(.orange)
                    Text(streak.days, format: .number)
                    Text(LocalizedStringKey(streak.days == 1 ? "streakDay" : "streakDays"))
                    Spacer(minLength: 4)
                    if let todayMood = streak.todayMood {
                        let c = moodColor(todayMood)
                        Text("\(todayMood)/10")
                            .font(.caption2.bold()).monospacedDigit()
                            .foregroundStyle(c)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(c.opacity(0.15), in: Capsule())
                    }
                }.font(.subheadline.bold()).lineLimit(1).minimumScaleFactor(0.75)
            }
            HStack(alignment: .bottom, spacing: 5) {
                ForEach(0..<7, id: \.self) { i in
                    let loggedMood = streak.weekMoods?[i]
                    let active = streak.week[i]
                    VStack(spacing: 2) {
                        ZStack(alignment: .bottom) {
                            RoundedRectangle(cornerRadius: 5).fill(.secondary.opacity(0.13))
                                .frame(height: barHeight)
                            if let m = loggedMood {
                                RoundedRectangle(cornerRadius: 5).fill(moodColor(m))
                                    .frame(height: max(7, CGFloat(m) / 10.0 * barHeight))
                            } else if active {
                                RoundedRectangle(cornerRadius: 5).fill(moodColor(7).opacity(0.55))
                                    .frame(height: barHeight * 0.38)
                            }
                        }
                        Text(initials[i])
                            .font(.system(size: 9, weight: i == 6 ? .bold : .semibold))
                            .foregroundStyle(i == 6 ? .primary : .secondary)
                    }.frame(maxWidth: .infinity)
                }
            }
            if full { Text("blindDropQueueFull").font(.caption).foregroundStyle(.secondary) }
            else {
                VStack(spacing: 4) {
                    ForEach([1...5, 6...10], id: \.lowerBound) { range in
                        HStack(spacing: 4) {
                            ForEach(range, id: \.self) { value in
                                let color = moodColor(value)
                                let active = streak.todayMood == value
                                Button(intent: LogMoodIntent(value, view)) {
                                    Text(String(value))
                                        .font(.system(size: 11, weight: .bold)).monospacedDigit()
                                        .foregroundStyle(color)
                                        .frame(maxWidth: .infinity).frame(height: 22)
                                        .background(color.opacity(active ? 0.22 : 0.09), in: RoundedRectangle(cornerRadius: 6))
                                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(color, lineWidth: active ? 1.5 : 0))
                                }
                                .accessibilityLabel(Text("\(value)/10"))
                            }
                        }
                    }
                }
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
