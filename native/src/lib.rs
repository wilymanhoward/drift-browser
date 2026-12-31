//! Main-thread Windows caption drag. No worker, helper process or polling.
#![cfg(windows)]

use napi_sys::*;
use std::ptr::null_mut;
use windows::Win32::{
    Foundation::{HWND, LPARAM, POINT, WPARAM},
    System::Threading::GetCurrentThreadId,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

unsafe fn primary_down() -> bool {
    let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
        VK_RBUTTON
    } else {
        VK_LBUTTON
    };
    GetAsyncKeyState(key.0 as i32) < 0
}

// No argument queries the button. Only accept a handle from this UI thread.
unsafe fn request(env: napi_env, info: napi_callback_info) -> bool {
    let mut argc = 1;
    let mut arg = null_mut();
    if napi_get_cb_info(env, info, &mut argc, &mut arg, null_mut(), null_mut()) != 0
        || !primary_down()
    {
        return false;
    }
    if argc == 0 {
        return true;
    }
    let mut data = null_mut();
    let mut len = 0;
    if napi_get_buffer_info(env, arg, &mut data, &mut len) != 0
        || len != size_of::<HWND>()
        || data.is_null()
    {
        return false;
    }
    let hwnd = data.cast::<HWND>().read_unaligned();
    let mut point = POINT::default();
    if GetWindowThreadProcessId(hwnd, None) != GetCurrentThreadId()
        || GetCursorPos(&mut point).is_err()
    {
        return false;
    }
    // Use native cursor coordinates, including on mixed-DPI displays.
    let pos = (point.x as u16 as u32) | ((point.y as u32) << 16);
    let _ = ReleaseCapture();
    PostMessageW(
        Some(hwnd),
        WM_SYSCOMMAND,
        WPARAM((SC_MOVE | HTCAPTION) as usize),
        LPARAM(pos as isize),
    )
    .is_ok()
}

unsafe extern "C" fn caption_drag(env: napi_env, info: napi_callback_info) -> napi_value {
    let mut result = null_mut();
    napi_get_boolean(env, request(env, info), &mut result);
    result
}

/// # Safety
/// Called once by Electron's Node-API loader on the main thread.
#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(env: napi_env, _: napi_value) -> napi_value {
    std::mem::forget(napi_sys::setup());
    let mut function = null_mut();
    napi_create_function(
        env,
        c"captionDrag".as_ptr(),
        11,
        Some(caption_drag),
        null_mut(),
        &mut function,
    );
    function
}
