// Standalone check for the OS-level pieces the GUI relies on: primary-monitor
// capture (xcap), crop (image), and the Windows clipboard round-trip (arboard).
// Run: cargo run --example capture_check -- <full.png> <crop.png>
use std::borrow::Cow;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let full_path = args.get(1).cloned().unwrap_or_else(|| "capture_full.png".into());
    let crop_path = args.get(2).cloned().unwrap_or_else(|| "capture_crop.png".into());

    let started = Instant::now();
    let monitors = xcap::Monitor::all().expect("list monitors");
    let monitor = monitors
        .iter()
        .find(|m| m.is_primary())
        .unwrap_or_else(|| monitors.first().expect("at least one monitor"));
    let shot = monitor.capture_image().expect("capture primary monitor");
    let (w, h) = (shot.width(), shot.height());
    let full = image::RgbaImage::from_raw(w, h, shot.into_raw()).expect("rebuild image");
    full.save(&full_path).expect("save full png");

    // Crop the centre quarter, as the region-capture command would.
    let (cw, ch) = (w / 2, h / 2);
    let cropped = image::imageops::crop_imm(&full, w / 4, h / 4, cw, ch).to_image();
    cropped.save(&crop_path).expect("save cropped png");

    // Clipboard set + read-back round-trip.
    let mut clipboard = arboard::Clipboard::new().expect("open clipboard");
    clipboard
        .set_image(arboard::ImageData { width: cw as usize, height: ch as usize, bytes: Cow::Owned(cropped.into_raw()) })
        .expect("set clipboard image");
    let back = clipboard.get_image().expect("read clipboard image back");

    println!(
        "OK capture={}x{} crop={}x{} clipboard_readback={}x{} elapsed={:?}",
        w, h, cw, ch, back.width, back.height, started.elapsed()
    );
    println!("full_png={full_path}");
    println!("crop_png={crop_path}");
}
