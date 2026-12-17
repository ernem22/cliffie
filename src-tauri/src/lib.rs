// Tüm iş mantığı JS tarafındaki core/ + adapters/ katmanındadır.
// Rust kabuğu WebView'ı, eklentileri ve masaüstü davranışını (tepsi + yüzen mini pencere) sağlar.
//
// Kapat düğmesi uygulamayı kapatmaz: ana pencere gizlenir, tepsiye iner ve ekranda yüzen
// "mini" pencere (Cliffie balonu) görünür. Veriye yalnız ana pencere yazar; mini pencere
// olaylarla ana pencereden ister (iki WebView aynı watchlist.json'a yazmasın).
//
// Bellek: RAM'in neredeyse tamamı WebView2 süreçleridir. Ana pencere gizlenince/küçülünce arka plana
// alınır (bkz. set_background); mini pencere görünmediği sürece hiç yaşamaz (ayrı renderer süreci).
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

const MINI: &str = "mini";
const BUBBLE: f64 = 44.0;

/// Ana pencere şu an arka planda mı (gizli ya da küçültülmüş).
static MAIN_BG: AtomicBool = AtomicBool::new(false);

/// Ana pencere arka plana geçti (true) ya da geri geldi (false). Ölçüm (tepside, 2026-12-16): 160 → 105 MB.
/// - JS'e `app:background`: görünüm DOM'u (yüzlerce poster) boşaltılır, dönüşte yeniden çizilir.
///   Store, mini köprüsü, eşitleme ve yayın denetimi çalışmayı sürdürür (bkz. app.js WF.inBackground).
/// - WebView2 görünmez: sayfa "hidden" olur; Chromium çizim katmanlarını ve GPU kaynaklarını bırakır.
///   Olaylar (mini köprüsü) çalışır; zamanlayıcılar en çok ~1 sn kısılır, yazma kuyruğu zamanlayıcısızdır.
/// - Bellek hedefi Low (ICoreWebView2_19): renderer önbelleklerini bırakır.
fn set_background(w: &WebviewWindow, bg: bool) {
    if MAIN_BG.swap(bg, Ordering::SeqCst) == bg {
        return;
    }
    let _ = w.app_handle().emit_to(w.label(), "app:background", bg);
    #[cfg(windows)]
    {
        let _ = w.with_webview(move |wv| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::*;
            use windows_core::Interface;
            let ctl = wv.controller();
            let _ = ctl.SetIsVisible(!bg);
            let Ok(core) = ctl.CoreWebView2() else { return };
            if let Ok(c19) = core.cast::<ICoreWebView2_19>() {
                let level = if bg {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = c19.SetMemoryUsageTargetLevel(level);
            }
        });
    }
}

fn show_main(app: &AppHandle) {
    // Mini yalnız ana pencere görünmezken var olur; gizlemek yerine kapatılır ki renderer süreci de gitsin.
    if let Some(w) = app.get_webview_window(MINI) {
        let _ = w.destroy();
    }
    if let Some(w) = app.get_webview_window("main") {
        set_background(&w, false);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn show_mini(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MINI) {
        let _ = w.emit("mini:shown", ());
        let _ = w.show();
        return;
    }
    // İlk kez: gizli kurulur; mini.js konumunu ayarlayıp kendini gösterir.
    let _ = WebviewWindowBuilder::new(app, MINI, WebviewUrl::App("mini.html".into()))
        .title("Cliffie")
        .inner_size(BUBBLE, BUBBLE)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build();
}

/// Ana pencere bekleyen yazımları bitirsin, sonra çık. Ana WebView yanıt vermezse 4 sn sonra yine çık.
fn request_quit(app: &AppHandle) {
    if app.get_webview_window("main").is_some() {
        let _ = app.emit_to("main", "app:quit", ());
        let h = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            h.exit(0);
        });
    } else {
        app.exit(0);
    }
}

#[tauri::command]
fn open_main(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Tek kopya: ikinci açılış yeni süreç başlatmaz, açık pencereyi öne getirir.
    // (İki süreç aynı watchlist.json'a yazarsa veri kaybı olabilir.) İlk kaydedilen eklenti olmalı.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }));
    }

    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![open_main, quit_app])
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Cliffie'yi aç", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Çıkış", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::with_id("cliffie")
                .tooltip("Cliffie")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => request_quit(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = e
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let Some(main) = window.app_handle().get_webview_window("main") else {
                return;
            };
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                    set_background(&main, true);
                    show_mini(window.app_handle());
                }
                // Küçültme/geri getirme Resized olarak gelir (Windows küçültmede 0×0 değil simge boyutu bildirir,
                // bu yüzden boyuta değil is_minimized'a bakılır). Gizliyken (tepside) gelen Resized durumu değiştirmez.
                WindowEvent::Resized(_) if window.is_visible().unwrap_or(false) => {
                    set_background(&main, window.is_minimized().unwrap_or(false));
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("Watchflow başlatılırken hata oluştu");
}
