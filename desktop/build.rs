fn main() {
    println!("cargo:rerun-if-changed=assets/nori-fold-mark.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let mut resource = winresource::WindowsResource::new();
    resource.set_icon("assets/nori-fold-mark.ico");
    resource.set("ProductName", "tickumami");
    resource.set("FileDescription", "tickumami");
    resource.set("CompanyName", "tickumami");
    if let Err(error) = resource.compile() {
        panic!("could not embed the Nori Fold icon: {error}");
    }
}
