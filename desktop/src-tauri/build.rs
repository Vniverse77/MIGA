fn main() {
    // Google Play matches native crash reports to our symbols by the build ID, the NDK linker adds none by itself.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,--build-id=sha1");
    }
    tauri_build::build()
}
