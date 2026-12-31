// Chromium chooses the adapter before Electron's ready event. Only a
// positive AC reading opts in. Unknown power sources follow Windows.
#[cfg(windows)]
fn main() -> std::process::ExitCode {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    // SAFETY: the API writes a single SYSTEM_POWER_STATUS into this local.
    if unsafe { GetSystemPowerStatus(&mut status) }.is_ok() && status.ACLineStatus == 1 {
        std::process::ExitCode::SUCCESS
    } else {
        std::process::ExitCode::FAILURE
    }
}

#[cfg(not(windows))]
fn main() -> std::process::ExitCode {
    std::process::ExitCode::FAILURE
}
