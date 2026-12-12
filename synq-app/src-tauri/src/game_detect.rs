use std::process::Command;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DetectedGameEvent {
    pub playing: bool,
    pub game_name: Option<String>,
}

const KNOWN_GAMES: &[(&str, &str)] = &[
    ("valorant-win64-shipping.exe", "Valorant"),
    ("valorant.exe", "Valorant"),
    ("cs2.exe", "Counter-Strike 2"),
    ("csgo.exe", "CS:GO"),
    ("league of legends.exe", "League of Legends"),
    ("dota2.exe", "Dota 2"),
    ("fortniteclient-win64-shipping.exe", "Fortnite"),
    ("gta5.exe", "GTA V"),
    ("fivem.exe", "FiveM"),
    ("fivem_gtaprocess.exe", "FiveM"),
    ("r5apex.exe", "Apex Legends"),
    ("overwatch.exe", "Overwatch 2"),
    ("rocketleague.exe", "Rocket League"),
    ("rustclient.exe", "Rust"),
    ("eldenring.exe", "Elden Ring"),
    ("cyberpunk2077.exe", "Cyberpunk 2077"),
    ("robloxplayerbeta.exe", "Roblox"),
    ("rainbowsix.exe", "Rainbow Six Siege"),
    ("tslgame.exe", "PUBG"),
    ("cod.exe", "Call of Duty"),
    ("modernwarfare.exe", "Call of Duty"),
    ("minecraft.windows.exe", "Minecraft"),
    ("lunar client.exe", "Minecraft (Lunar)"),
    ("badlion client.exe", "Minecraft (Badlion)"),
    ("feather.exe", "Minecraft (Feather)"),
    ("tlauncher.exe", "Minecraft"),
    ("terraria.exe", "Terraria"),
    ("stardew valley.exe", "Stardew Valley"),
    ("genshinimpact.exe", "Genshin Impact"),
    ("starrail.exe", "Honkai: Star Rail"),
    ("escapefromtarkov.exe", "Escape from Tarkov"),
    ("marvel-win64-shipping.exe", "Marvel Rivals"),
    ("deadbydaylight-win64-shipping.exe", "Dead by Daylight"),
    ("rdr2.exe", "Red Dead Redemption 2"),
    ("witcher3.exe", "The Witcher 3"),
    ("bg3.exe", "Baldur's Gate 3"),
    ("bg3_dx11.exe", "Baldur's Gate 3"),
    ("palworld-win64-shipping.exe", "Palworld"),
    ("helldivers2.exe", "Helldivers 2"),
    ("bf2042.exe", "Battlefield 2042"),
    ("fc24.exe", "EA Sports FC 24"),
    ("fc25.exe", "EA Sports FC 25"),
    ("fifa23.exe", "FIFA 23"),
    ("hollow_knight.exe", "Hollow Knight"),
    ("hades.exe", "Hades"),
    ("hades2.exe", "Hades II"),
    ("lethal company.exe", "Lethal Company"),
    ("phasmophobia.exe", "Phasmophobia"),
    ("among us.exe", "Among Us"),
    ("warframe.x64.exe", "Warframe"),
    ("destiny2.exe", "Destiny 2"),
    ("wow.exe", "World of Warcraft"),
    ("ffxiv_dx11.exe", "Final Fantasy XIV"),
    ("forzahorizon5.exe", "Forza Horizon 5"),
    ("assetto_corsa.exe", "Assetto Corsa"),
    ("eurotrucks2.exe", "Euro Truck Simulator 2"),
    ("fallguys_client_game.exe", "Fall Guys"),
    ("brawlhalla.exe", "Brawlhalla"),
    ("osu!.exe", "osu!"),
    ("geometrydash.exe", "Geometry Dash"),
];

pub fn detect_running_game() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        let output = Command::new("tasklist")
            .args(["/FO", "CSV", "/NH"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;

        let stdout = String::from_utf8_lossy(&output.stdout).to_lowercase();
        for (exe, label) in KNOWN_GAMES {
            if stdout.contains(exe) {
                return Some((*label).to_string());
            }
        }

        // Also detect Minecraft Java Edition via javaw.exe with Minecraft window title
        if stdout.contains("javaw.exe") {
            if let Ok(win_out) = Command::new("tasklist")
                .args(["/FI", "IMAGENAME eq javaw.exe", "/V", "/FO", "CSV", "/NH"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                let titles = String::from_utf8_lossy(&win_out.stdout).to_lowercase();
                if titles.contains("minecraft") || titles.contains("lunar") || titles.contains("feather") {
                    return Some("Minecraft".to_string());
                }
            }
        }
    }

    None
}

pub fn spawn_game_watcher(app: AppHandle) {
    tokio::spawn(async move {
        let mut last_game: Option<String> = None;
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(7));
        loop {
            interval.tick().await;
            let detected = tokio::task::spawn_blocking(detect_running_game)
                .await
                .ok()
                .flatten();

            if detected != last_game {
                last_game = detected.clone();
                let evt = DetectedGameEvent {
                    playing: detected.is_some(),
                    game_name: detected,
                };
                let _ = app.emit("synq:game_detected", &evt);
            }
        }
    });
}
