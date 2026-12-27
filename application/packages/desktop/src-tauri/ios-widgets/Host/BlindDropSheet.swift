import SwiftUI

struct BlindDropSheet: View {
    let dismiss: () -> Void
    @State private var accountEpoch: String?
    @State private var target = DropTarget.note
    @State private var title = ""
    @State private var text = ""
    @State private var failure: String?
    @FocusState private var editing: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                if accountEpoch != nil {
                    Text("blindDropSubtitle").font(.footnote).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Picker("blindDropTitle", selection: $target) {
                        ForEach(DropTarget.allCases, id: \.self) { kind in
                            Text(LocalizedStringKey("action" + kind.rawValue.capitalized)).tag(kind)
                        }
                    }.pickerStyle(.segmented)
                    if target != .journal {
                        TextField("blindDropTitlePlaceholder", text: $title).font(.headline)
                        Divider()
                    }
                    ZStack(alignment: .topLeading) {
                        if text.isEmpty {
                            Text("blindDropPlaceholder").foregroundStyle(.secondary).padding(.top, 8).padding(.leading, 5)
                        }
                        TextEditor(text: $text).scrollContentBackground(.hidden).focused($editing)
                    }
                }
                if let failure { Text(verbatim: failure).foregroundStyle(.red) }
            }
            .padding()
            .navigationTitle("blindDropTitle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("blindDropCancel", action: dismiss) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("blindDropSave", action: submit)
                        .disabled(accountEpoch == nil || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .onAppear {
            do {
                accountEpoch = try WidgetStore().session().accountEpoch
                editing = true
            } catch { failure = error.localizedDescription }
        }
    }

    private func submit() {
        guard let accountEpoch else { return }
        do {
            try WidgetStore().drop(accountEpoch: accountEpoch, target: target,
                                   title: target == .journal || title.isEmpty ? nil : title, text: text)
            NotificationCenter.default.post(name: .init("pn-widget-outbox"), object: nil)
            dismiss()
        } catch {
            failure = (error as? WidgetError ?? .saveFailed).localizedDescription
        }
    }
}
