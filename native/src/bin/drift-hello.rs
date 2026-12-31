// Only the owning window handle and a fixed operation name cross this boundary.
// Windows handles the PIN or biometric. Drift receives only the outcome.
#[cfg(windows)]
fn verify() -> windows::core::Result<&'static str> {
    use windows::{
        core::{factory, HSTRING},
        Security::Credentials::UI::{
            UserConsentVerificationResult as ResultCode, UserConsentVerifier as Verifier,
            UserConsentVerifierAvailability as Availability,
        },
        Win32::{
            Foundation::HWND, System::WinRT::IUserConsentVerifierInterop,
            UI::WindowsAndMessaging::GetForegroundWindow,
        },
    };
    use windows_future::IAsyncOperation;

    let mut args = std::env::args().skip(1);
    let handle = args
        .next()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    let operation = args.next();
    match Verifier::CheckAvailabilityAsync()?.join()? {
        Availability::Available => (),
        Availability::NotConfiguredForUser => return Ok("setup"),
        _ => return Ok("unavailable"),
    }
    let message = match operation.as_deref() {
        Some("check") => return Ok("available"),
        Some("enable") => "Turn on Windows Hello for password autofill in Drift",
        Some("disable") => "Turn off Windows Hello for password autofill in Drift",
        Some("fill") => "Fill a saved password in Drift",
        _ => return Ok("unavailable"),
    };
    let owner = HWND(handle as *mut _);
    if handle == 0 || unsafe { GetForegroundWindow() } != owner {
        return Ok("cancelled");
    }
    let interop = factory::<Verifier, IUserConsentVerifierInterop>()?;
    let request: IAsyncOperation<ResultCode> =
        unsafe { interop.RequestVerificationForWindowAsync(owner, &HSTRING::from(message))? };
    Ok(match request.join()? {
        ResultCode::Verified => "verified",
        ResultCode::Canceled => "cancelled",
        ResultCode::NotConfiguredForUser => "setup",
        _ => "unavailable",
    })
}

#[cfg(windows)]
fn main() {
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};
    if unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_err() {
        return;
    }
    let result = verify();
    unsafe { RoUninitialize() };
    println!("{}", result.unwrap_or("unavailable"));
}

#[cfg(not(windows))]
fn main() {
    println!("unavailable");
}
