# Escribe una ruta en el cuadro de Windows de la app (abrir o guardar) y pulsa Abrir o Guardar.
# Varias rutas: "una" "otra".
param([int]$Proceso, [string]$Ruta)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Cuadro {
  public delegate bool Cada(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Cada f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Cada f, IntPtr l);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  // Al guardar, el nombre está más adentro que al abrir.
  public static IntPtr Nombre(IntPtr d) {
    IntPtr r = GetDlgItem(d, 1148);
    if (r == IntPtr.Zero) r = GetDlgItem(d, 1152); // al elegir una carpeta
    if (r != IntPtr.Zero || d == IntPtr.Zero) return r;
    EnumChildWindows(d, (h, l) => { var s = new StringBuilder(64); GetClassName(h, s, 64);
      if (GetDlgCtrlID(h) == 1001 && s.ToString() == "Edit") { r = h; return false; } return true; }, IntPtr.Zero);
    return r;
  }
  public static IntPtr Buscar(uint proceso) {
    IntPtr r = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var s = new StringBuilder(64); GetClassName(h, s, 64);
      if (p == proceso && s.ToString() == "#32770") { r = h; return false; } return true; }, IntPtr.Zero);
    return r;
  }
}
'@
for ($i = 0; $i -lt 60; $i++) {
  $d = [Cuadro]::Buscar($Proceso)
  $n = [Cuadro]::Nombre($d); $b = [Cuadro]::GetDlgItem($d, 1)
  if ($n -ne 0 -and $b -ne 0) { break }
  Start-Sleep -Milliseconds 200
}
if ($n -eq 0 -or $b -eq 0) { Write-Error 'No apareció el cuadro'; exit 1 }
Start-Sleep -Milliseconds 800
# Se escribe como lo haría una persona: reemplazando la selección, para que el cuadro note el cambio.
if ([Cuadro]::GetDlgItem($d, 1148) -eq 0 -and [Cuadro]::GetDlgItem($d, 1152) -eq 0) { [void][Cuadro]::PostMessage($n, 0x00B1, 0, -1); Start-Sleep -Milliseconds 200; [void][Cuadro]::SendMessage($n, 0x00C2, 1, $Ruta) }  # EM_SETSEL, EM_REPLACESEL
else { [void][Cuadro]::SendMessage($n, 0x000C, 0, $Ruta) }  # WM_SETTEXT
[void][Cuadro]::PostMessage($b, 0x00F5, 0, 0)       # BM_CLICK
