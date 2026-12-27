use super::*;

fn temp_root(label: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("pn-widgets-{label}-{nanos}"));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

const UUID_A: &str = "11111111-1111-4111-8111-111111111111";
const UUID_B: &str = "22222222-2222-4222-8222-222222222222";
const UUID_C: &str = "33333333-3333-4333-8333-333333333333";

#[test]
fn writes_and_clears_session_and_snapshot() {
    let root = temp_root("session-snap");
    write_session_in(
        &root,
        Some(WidgetSessionInput {
            account_epoch: UUID_A.to_owned(),
            content_enabled: true,
        }),
    )
    .expect("write session");
    assert!(root.join(META_DIR).join(SESSION_FILE).exists());

    write_snapshot_in(
        &root,
        Some(WidgetSnapshotInput {
            account_epoch: UUID_A.to_owned(),
            content_epoch: UUID_B.to_owned(),
            updated_at: 1_766_700_000_000,
            day: "2026-12-26".to_owned(),
            streak: Some(WidgetStreakSnapshot {
                days: 14,
                week: vec![true, true, true, true, true, true, false],
                week_moods: Some(vec![Some(6), Some(7), None, Some(5), Some(8), Some(9), None]),
                today_mood: Some(7),
            }),
            tasks: Some(vec![
                WidgetTaskSnapshot {
                    id: UUID_C.to_owned(),
                    kind: "standalone".to_owned(),
                    title: "Renew passport".to_owned(),
                    due_label: Some("Today".to_owned()),
                    overdue: false,
                    done: false,
                    can_quick_complete: true,
                    occurrence: Some(0),
                    expected_updated_at: Some("2026-12-26T04:00:00.000Z".to_owned()),
                    note_id: None,
                    line_hash: None,
                },
                WidgetTaskSnapshot {
                    id: format!("{UUID_C}:a1b2c3d4e5f6"),
                    kind: "noteTask".to_owned(),
                    title: "Check exclusions".to_owned(),
                    due_label: None,
                    overdue: false,
                    done: false,
                    can_quick_complete: true,
                    occurrence: None,
                    expected_updated_at: None,
                    note_id: Some(UUID_C.to_owned()),
                    line_hash: Some("a1b2c3d4e5f6".to_owned()),
                },
            ]),
            pinned_note: Some(WidgetPinnedNoteSnapshot {
                id: UUID_C.to_owned(),
                title: "Packing List".to_owned(),
                excerpt: "- Charger\n- Adapter".to_owned(),
                updated_at: "2026-12-26T03:58:00.000Z".to_owned(),
            }),
        }),
    )
    .expect("write snapshot");
    assert!(root.join(META_DIR).join(SNAPSHOT_FILE).exists());

    // Clearing snapshot leaves session intact.
    write_snapshot_in(&root, None).expect("clear snapshot");
    assert!(!root.join(META_DIR).join(SNAPSHOT_FILE).exists());
    assert!(root.join(META_DIR).join(SESSION_FILE).exists());

    clear_all_in(&root).expect("clear all");
    assert!(!root.join(META_DIR).join(SESSION_FILE).exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn validates_outbox_discriminated_entries_and_cjk_caps() {
    let root = temp_root("outbox");
    let outbox = root.join(OUTBOX_DIR);
    std::fs::create_dir_all(&outbox).expect("mkdir");

    // Valid blindDrop, mood, standalone taskComplete, noteTask taskComplete
    let drop_json = serde_json::json!({
        "v": 1,
        "id": UUID_A,
        "kind": "blindDrop",
        "createdAt": 200,
        "accountEpoch": UUID_A,
        "target": "task",
        "title": "Buy milk",
        "text": "Oat milk from corner shop",
        "journalDay": "2026-12-26"
    });
    std::fs::write(outbox.join(format!("{UUID_A}.json")), drop_json.to_string())
        .expect("write drop");

    let note_task_json = serde_json::json!({
        "v": 1,
        "id": UUID_B,
        "kind": "taskComplete",
        "createdAt": 100,
        "accountEpoch": UUID_A,
        "contentEpoch": UUID_B,
        "taskKind": "noteTask",
        "noteId": UUID_C,
        "lineHash": "0123456789ab"
    });
    std::fs::write(
        outbox.join(format!("{UUID_B}.json")),
        note_task_json.to_string(),
    )
    .expect("write noteTask");

    // Oversized CJK text (> 4000 UTF-8 bytes, 1500 CJK chars = 4500 bytes) must be rejected & deleted
    let cjk_over = "あ".repeat(1500);
    let bad_cjk = serde_json::json!({
        "v": 1,
        "id": UUID_C,
        "kind": "blindDrop",
        "createdAt": 300,
        "accountEpoch": UUID_A,
        "target": "note",
        "text": cjk_over,
        "journalDay": "2026-12-26"
    });
    std::fs::write(outbox.join(format!("{UUID_C}.json")), bad_cjk.to_string())
        .expect("write cjk");

    // Non-UUID filename must be rejected & deleted
    std::fs::write(outbox.join("evil.json"), "{}").expect("write evil");

    // Full 1-10 mood scale accepted; 0 or 11 rejected & deleted
    let uuid_d = "44444444-4444-4444-8444-444444444444";
    let uuid_e = "55555555-5555-4555-8555-555555555555";
    std::fs::write(
        outbox.join(format!("{uuid_d}.json")),
        serde_json::json!({
            "v": 1, "id": uuid_d, "kind": "mood", "createdAt": 150,
            "accountEpoch": UUID_A, "contentEpoch": UUID_B, "day": "2026-12-26", "value": 8
        })
        .to_string(),
    )
    .expect("write mood 8");
    std::fs::write(
        outbox.join(format!("{uuid_e}.json")),
        serde_json::json!({
            "v": 1, "id": uuid_e, "kind": "mood", "createdAt": 160,
            "accountEpoch": UUID_A, "contentEpoch": UUID_B, "day": "2026-12-26", "value": 11
        })
        .to_string(),
    )
    .expect("write mood 11");

    let items = list_outbox_in(&root);
    assert_eq!(items.len(), 3);
    // Sorted chronologically: createdAt 100 (UUID_B), 150 (uuid_d), 200 (UUID_A)
    assert_eq!(outbox_sort_key(&items[0]), (100, UUID_B));
    assert_eq!(outbox_sort_key(&items[1]), (150, uuid_d));
    assert_eq!(outbox_sort_key(&items[2]), (200, UUID_A));
    assert!(!outbox.join(format!("{UUID_C}.json")).exists());
    assert!(!outbox.join(format!("{uuid_e}.json")).exists());
    assert!(!outbox.join("evil.json").exists());

    remove_outbox_in(&root, UUID_A).expect("remove A");
    assert!(!outbox.join(format!("{UUID_A}.json")).exists());

    let _ = std::fs::remove_dir_all(&root);
}

#[cfg(unix)]
#[test]
fn refuses_symlinks_in_outbox() {
    let root = temp_root("symlink");
    let outbox = root.join(OUTBOX_DIR);
    std::fs::create_dir_all(&outbox).expect("mkdir");
    let target = root.join("secret.txt");
    std::fs::write(&target, "secret").expect("write target");
    let link = outbox.join(format!("{UUID_A}.json"));
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let items = list_outbox_in(&root);
    assert!(items.is_empty());
    assert!(!link.exists());
    assert!(target.exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn validates_shortcuts_and_launch_actions() {
    let ok = sanitize_shortcuts(vec![
        WidgetShortcutItem {
            kind: "note".to_owned(),
            title: "New note".to_owned(),
        },
        WidgetShortcutItem {
            kind: "journal".to_owned(),
            title: "Journal".to_owned(),
        },
    ])
    .expect("valid shortcuts");
    assert_eq!(ok.len(), 2);
    assert!(sanitize_shortcuts(vec![]).expect("empty ok").is_empty());
    assert!(sanitize_shortcuts(vec![WidgetShortcutItem {
        kind: "evil".to_owned(),
        title: "Bad".to_owned()
    }])
    .is_err());

    assert!(sanitize_launch_action(WidgetLaunchAction {
        kind: "openNote".to_owned(),
        note_id: Some("not-a-uuid".to_owned())
    })
    .is_none());
    assert!(sanitize_launch_action(WidgetLaunchAction {
        kind: "openNote".to_owned(),
        note_id: Some(UUID_A.to_owned())
    })
    .is_some());
}
