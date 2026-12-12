mod game_detect;
mod parser;
mod protocol;
mod ws_client;

use std::sync::Arc;

use chrono::{DateTime, Utc};
use game_detect::{detect_running_game, DetectedGameEvent};
use parser::{parse_voice_transcript, ParsedVoiceStatus};
use protocol::{ClientPacket, PresenceStatus, ScheduleStatus};
use tauri::{AppHandle, State};
use ws_client::{ConnectionConfig, WsClientState};

#[tauri::command]
async fn connect_server(
    app: AppHandle,
    state: State<'_, Arc<WsClientState>>,
    ws_url: String,
    room_code: String,
    user_id: String,
    display_name: String,
    avatar_data: Option<String>,
) -> Result<(), String> {
    let cfg = ConnectionConfig {
        ws_url,
        room_code,
        user_id,
        display_name,
        avatar_data,
    };
    state.inner().connect(app, cfg).await
}

#[tauri::command]
async fn send_chat(
    state: State<'_, Arc<WsClientState>>,
    body: String,
    image_data: Option<String>,
) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::SendMessage { body, image_data })
        .await
}

#[tauri::command]
async fn set_typing(state: State<'_, Arc<WsClientState>>, is_typing: bool) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::Typing { is_typing })
        .await
}

#[tauri::command]
async fn mark_read(
    state: State<'_, Arc<WsClientState>>,
    message_ids: Vec<String>,
) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::MarkRead { message_ids })
        .await
}

#[tauri::command]
async fn update_presence(
    state: State<'_, Arc<WsClientState>>,
    status: PresenceStatus,
    location: String,
    custom_note: String,
    avatar_data: Option<String>,
    return_at: Option<DateTime<Utc>>,
    updated_via_voice: bool,
) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::UpdatePresence {
            status,
            location,
            custom_note,
            avatar_data,
            return_at,
            updated_via_voice,
        })
        .await
}

#[tauri::command]
async fn parse_and_publish_voice_status(
    state: State<'_, Arc<WsClientState>>,
    transcript: String,
    avatar_data: Option<String>,
) -> Result<ParsedVoiceStatus, String> {
    let parsed = parse_voice_transcript(&transcript, Utc::now());
    state
        .inner()
        .send_packet(&ClientPacket::UpdatePresence {
            status: parsed.status.clone(),
            location: parsed.location.clone(),
            custom_note: parsed.custom_note.clone(),
            avatar_data,
            return_at: parsed.return_at,
            updated_via_voice: true,
        })
        .await?;
    Ok(parsed)
}

#[tauri::command]
async fn create_schedule(
    state: State<'_, Arc<WsClientState>>,
    title: String,
    note: String,
    scheduled_for: DateTime<Utc>,
) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::CreateSchedule {
            title,
            note,
            scheduled_for,
        })
        .await
}

#[tauri::command]
async fn respond_schedule(
    state: State<'_, Arc<WsClientState>>,
    schedule_id: String,
    status: ScheduleStatus,
    snooze_minutes: Option<i64>,
) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::RespondSchedule {
            schedule_id,
            status,
            snooze_minutes,
        })
        .await
}

#[tauri::command]
async fn cancel_schedule(
    state: State<'_, Arc<WsClientState>>,
    schedule_id: String,
) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::CancelSchedule { schedule_id })
        .await
}

#[tauri::command]
async fn send_nudge(state: State<'_, Arc<WsClientState>>, reason: String) -> Result<(), String> {
    state
        .inner()
        .send_packet(&ClientPacket::Nudge { reason })
        .await
}

#[tauri::command]
async fn check_running_game() -> Result<DetectedGameEvent, String> {
    let detected = tokio::task::spawn_blocking(detect_running_game)
        .await
        .map_err(|e| e.to_string())?;
    Ok(DetectedGameEvent {
        playing: detected.is_some(),
        game_name: detected,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let ws_state = Arc::new(WsClientState::new());

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(ws_state)
        .setup(|app| {
            game_detect::spawn_game_watcher(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connect_server,
            send_chat,
            set_typing,
            mark_read,
            update_presence,
            parse_and_publish_voice_status,
            create_schedule,
            respond_schedule,
            cancel_schedule,
            send_nudge,
            check_running_game
        ])
        .run(tauri::generate_context!())
        .expect("error while running Synq");
}
