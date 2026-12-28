# Maneja el instalador o el desinstalador con sus ventanas, como una persona. Muestra lo que dice cada página.
# Uso: powershell -File asistente.ps1 -Programa <exe> [-Argumentos ...] [-Borrar si|no] [-Capturas carpeta]. Con -Programa "" sigue una ventana ya abierta.
param([string]$Programa, [string]$Argumentos = "", [string]$Borrar = "no", [string]$Capturas = "", [string]$Titulo = "VideoForja")
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices; using System.Text;
public class Control { public IntPtr H; public string Clase, Texto; public bool Activo; }
public static class V {
  delegate bool F(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] struct R { public int a, b, c, d; }
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, F f, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder s);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  static Control Leer(IntPtr h) {
    var c = new StringBuilder(64); GetClassName(h, c, 64);
    var t = new StringBuilder(2048); SendMessage(h, 0x000D, (IntPtr)2048, t);
    return new Control { H = h, Clase = c.ToString(), Texto = t.ToString(), Activo = IsWindowEnabled(h) };
  }
  // La ventana del asistente que admite pulsaciones: si hay un aviso, la principal está desactivada.
  public static Control Principal(string titulo) {
    Control r = null;
    EnumWindows((h, p) => { if (IsWindowVisible(h) && IsWindowEnabled(h)) { var c = new StringBuilder(64); GetClassName(h, c, 64); if (c.ToString() == "#32770") { var x = Leer(h); if (x.Texto.Contains(titulo)) { r = x; return false; } } } return true; }, IntPtr.Zero);
    return r;
  }
  public static List<Control> Dentro(IntPtr v) { var l = new List<Control>(); EnumChildWindows(v, (h, p) => { if (IsWindowVisible(h)) l.Add(Leer(h)); return true; }, IntPtr.Zero); return l; }
  public static bool Marcado(IntPtr h) { return SendMessage(h, 0x00F0, IntPtr.Zero, null) == (IntPtr)1; }
  public static void Pulsar(IntPtr h) { PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); }
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  // Como un clic en un botón, aunque la ventana no esté delante.
  public static void Elegir(IntPtr h) { PostMessage(GetParent(h), 0x0111, (IntPtr)GetDlgCtrlID(h), h); }
  public static void Foto(IntPtr h, string ruta) {
    R r; GetWindowRect(h, out r);
    using (var b = new Bitmap(r.c - r.a, r.d - r.b)) { using (var g = Graphics.FromImage(b)) { var dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); } b.Save(ruta); }
  }
}
"@
if ($Programa) { if ($Argumentos) { Start-Process $Programa $Argumentos } else { Start-Process $Programa } }
$fin = (Get-Date).AddSeconds(100); $antes = ""; $n = 0; $visto = $false; $sin = 0
while ((Get-Date) -lt $fin) {
  Start-Sleep -Milliseconds 500
  $v = [V]::Principal($Titulo)
  if (-not $v) { if ($visto -and (++$sin -gt 10)) { if ($antes -match "Terminar|Cerrar|siguen en") { "FIN"; exit 0 }; "SE CERRÓ ANTES DE LA PÁGINA FINAL"; exit 1 }; continue }
  $visto = $true; $sin = 0
  $todos = [V]::Dentro($v.H)
  $texto = ($todos | Where-Object { $_.Texto -and $_.Clase -in "Static", "Button", "Edit" } | ForEach-Object { $_.Texto -replace "\s+", " " -replace "&", "" } | Select-Object -Unique) -join " | "
  $pagina = $texto -replace "(Ver detalles) \|.*", "`$1"
  if ($pagina -ne $antes) {
    $antes = $pagina; $n++; "[$n] $texto"
    if ($Capturas) { [V]::Foto($v.H, (Join-Path $Capturas "asistente-$n.png")) }
  }
  foreach ($casilla in $todos | Where-Object { $_.Clase -eq "Button" -and $_.Texto -match "^&?Ejecutar|acceso directo" }) { if ([V]::Marcado($casilla.H)) { [V]::Pulsar($casilla.H); Start-Sleep -Milliseconds 200 } }
  $nombre = if ($texto -match "Borrar también los modelos") { if ($Borrar -eq "si") { "^S[ií]$" } else { "^No$" } } else { "^(Siguiente|Instalar|Actualizar|Reparar|Sustituir|Desinstalar|Terminar|Finalizar|Cerrar|Aceptar)( >)?$" }
  $boton = $todos | Where-Object { $_.Clase -eq "Button" -and $_.Activo -and ($_.Texto -replace "&", "") -match $nombre } | Select-Object -First 1
  if ($boton) { [V]::Elegir($boton.H); Start-Sleep -Milliseconds 700 }
}
"SE ACABÓ EL TIEMPO"; exit 1
