param([long]$owner,[int]$x,[int]$y,[int]$endX,[int]$endY)
$ErrorActionPreference='Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Mouse {
 [DllImport("user32")] public static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32")] public static extern bool GetCursorPos(out System.Drawing.Point pt);
 [DllImport("user32")] public static extern void mouse_event(int flags,int x,int y,int data,UIntPtr extra);
 [DllImport("user32")] public static extern IntPtr WindowFromPoint(System.Drawing.Point pt);
 [DllImport("user32")] public static extern IntPtr GetAncestor(IntPtr w,int flag);
 [DllImport("user32")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
}
"@
[Mouse]::SetThreadDpiAwarenessContext([IntPtr](-4))
$p=New-Object System.Drawing.Point
[Mouse]::GetCursorPos([ref]$p)
[Mouse]::SetForegroundWindow([IntPtr]$owner)
Start-Sleep -Milliseconds 200
$start=New-Object System.Drawing.Point($x,$y)
if([Mouse]::GetAncestor([Mouse]::WindowFromPoint($start),2).ToInt64() -ne $owner) {throw "Test window obscured (foreground $([Mouse]::GetForegroundWindow()), target $([Mouse]::GetAncestor([Mouse]::WindowFromPoint($start),2)))"}
try {
  [Mouse]::SetCursorPos($x,$y)
  Start-Sleep -Milliseconds 120
  [Mouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 100
  if ([Mouse]::GetForegroundWindow().ToInt64() -ne $owner) { throw "Test window inactive" }
  for ($i=1;$i -le 40;$i++) {
    [Mouse]::SetCursorPos([int]($x+($endX-$x)*$i/40),[int]($y+($endY-$y)*$i/40))
    Start-Sleep -Milliseconds 22
  }
  Start-Sleep -Milliseconds 550
} finally {
  [Mouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 150
  [Mouse]::SetCursorPos($p.X,$p.Y)
}
