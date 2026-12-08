// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::borrow::Cow;
use std::io::Cursor;
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use image::{DynamicImage, ImageFormat, RgbaImage};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// The frozen primary-monitor screenshot held between starting a region
/// capture and committing (or cancelling) the selection.
#[derive(Default)]
struct AppState {
    shot: Mutex<Option<RgbaImage>>,
}

#[derive(Serialize)]
struct ShotData {
    data: String,
    width: u32,
    height: u32,
}

/// Captures the primary monitor and converts it into this crate's `image`
/// type via raw RGBA bytes, so it does not matter which `image` version
/// `xcap` was built against.
fn capture_primary() -> Result<RgbaImage, String> {
    use xcap::Monitor;
    let monitors = Monitor::all().map_err(|e| e.to_string())?;
    let monitor = monitors
        .iter()
        .find(|m| m.is_primary())
        .or_else(|| monitors.first())
        .ok_or_else(|| "No monitor found.".to_string())?;
    let shot = monitor.capture_image().map_err(|e| e.to_string())?;
    let (w, h) = (shot.width(), shot.height());
    RgbaImage::from_raw(w, h, shot.into_raw())
        .ok_or_else(|| "Capture buffer size did not match its dimensions.".to_string())
}

fn png_data_url(img: &RgbaImage) -> Result<String, String> {
    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(img.clone())
        .write_to(&mut buf, ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
    Ok(format!("data:image/png;base64,{encoded}"))
}

fn decode_base64_png(data: &str) -> Result<Vec<u8>, String> {
    let payload = data.rsplit("base64,").next().unwrap_or(data);
    base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| e.to_string())
}

fn hide_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
}

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// Full-screen capture: hide our own window, grab the primary monitor,
/// show the window again, and return the PNG as a data URL.
#[tauri::command]
async fn capture_fullscreen(app: AppHandle) -> Result<String, String> {
    hide_main(&app);
    let img = tauri::async_runtime::spawn_blocking(|| {
        std::thread::sleep(Duration::from_millis(250));
        capture_primary()
    })
    .await
    .map_err(|e| e.to_string())??;
    show_main(&app);
    png_data_url(&img)
}

/// Starts an area capture: freeze the primary monitor and open a borderless
/// full-screen overlay window where the user drags to select a region.
#[tauri::command]
async fn begin_region_capture(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    hide_main(&app);
    let img = tauri::async_runtime::spawn_blocking(|| {
        std::thread::sleep(Duration::from_millis(250));
        capture_primary()
    })
    .await
    .map_err(|e| e.to_string())??;
    *state.shot.lock().unwrap() = Some(img);
    WebviewWindowBuilder::new(&app, "region", WebviewUrl::App("region.html".into()))
        .title("Screen Mark")
        .fullscreen(true)
        .always_on_top(true)
        .decorations(false)
        .skip_taskbar(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// The overlay asks for the frozen screenshot to display.
#[tauri::command]
fn region_screenshot(state: State<'_, AppState>) -> Result<ShotData, String> {
    let guard = state.shot.lock().unwrap();
    let shot = guard
        .as_ref()
        .ok_or_else(|| "The screenshot is no longer available.".to_string())?;
    Ok(ShotData {
        data: png_data_url(shot)?,
        width: shot.width(),
        height: shot.height(),
    })
}

/// The overlay commits a selection in physical pixels. Crop, hand the result
/// to the main window, close the overlay, and bring the main window back.
#[tauri::command]
fn commit_region(
    app: AppHandle,
    state: State<'_, AppState>,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Result<(), String> {
    let data = {
        let guard = state.shot.lock().unwrap();
        let shot = guard
            .as_ref()
            .ok_or_else(|| "The screenshot is no longer available.".to_string())?;
        let (iw, ih) = (shot.width(), shot.height());
        let x = x.min(iw.saturating_sub(1));
        let y = y.min(ih.saturating_sub(1));
        let w = w.min(iw - x).max(1);
        let h = h.min(ih - y).max(1);
        let cropped = image::imageops::crop_imm(shot, x, y, w, h).to_image();
        png_data_url(&cropped)?
    };
    *state.shot.lock().unwrap() = None;
    if let Some(region) = app.get_webview_window("region") {
        let _ = region.close();
    }
    show_main(&app);
    app.emit("capture-ready", serde_json::json!({ "data": data }))
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// The overlay was cancelled (Esc or the Cancel button).
#[tauri::command]
fn cancel_region(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    *state.shot.lock().unwrap() = None;
    if let Some(region) = app.get_webview_window("region") {
        let _ = region.close();
    }
    show_main(&app);
    Ok(())
}

/// Puts a PNG image on the Windows clipboard as a native bitmap so it pastes
/// into chat apps. WebView2's own async clipboard write is unreliable for
/// images, so the editor's copy path is routed here.
#[tauri::command]
fn copy_png_to_clipboard(data: String) -> Result<(), String> {
    let bytes = decode_base64_png(&data)?;
    let img = image::load_from_memory(&bytes)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let (width, height) = (img.width() as usize, img.height() as usize);
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard
        .set_image(arboard::ImageData {
            width,
            height,
            bytes: Cow::Owned(img.into_raw()),
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Opens a native Save dialog and writes the PNG. Returns the saved path, or
/// `None` if the user cancelled.
#[tauri::command]
fn save_png(data: String, name: String) -> Result<Option<String>, String> {
    let bytes = decode_base64_png(&data)?;
    let path = rfd::FileDialog::new()
        .set_file_name(&name)
        .add_filter("PNG image", &["png"])
        .save_file();
    match path {
        Some(p) => {
            std::fs::write(&p, &bytes).map_err(|e| e.to_string())?;
            Ok(Some(p.to_string_lossy().to_string()))
        }
        None => Ok(None),
    }
}

fn main() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            capture_fullscreen,
            begin_region_capture,
            region_screenshot,
            commit_region,
            cancel_region,
            copy_png_to_clipboard,
            save_png
        ])
        .run(tauri::generate_context!())
        .expect("error while running Screen Mark");
}
