import { quotePowerShell } from "./launcher.windows.ts";

// why: the tray shows the app's own icon, the one on the shortcuts and the app window; the drawn mark stays as the fallback when the file is missing
function composeTrayScript(iconFile: string | undefined): string {
  const iconLine = `$iconFile = ${quotePowerShell(iconFile ?? "")}`;
  const script = `${iconLine}\n${TRAY_SCRIPT}`;

  return script;
}

// why: the tray is a PowerShell script so Windows needs no new dependency (SPEC 4A); it speaks plain lines over stdin and stdout, so it never holds the access token, and it leaves when stdin closes, so it never outlives the service
const TRAY_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::SetUnhandledExceptionMode([System.Windows.Forms.UnhandledExceptionMode]::CatchException)
[System.Windows.Forms.Application]::add_ThreadException({ Stop-Tray })

function Send-TrayLine([string]$line) {
  try {
    [Console]::Out.WriteLine($line)
    [Console]::Out.Flush()
  } catch {
    Stop-Tray
  }
}

function New-TrayIcon {
  if ($iconFile -ne '' -and (Test-Path -LiteralPath $iconFile)) {
    try {
      return New-Object System.Drawing.Icon($iconFile, [System.Windows.Forms.SystemInformation]::SmallIconSize)
    } catch {
    }
  }
  $bitmap = New-Object System.Drawing.Bitmap 16, 16
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.Clear([System.Drawing.Color]::Transparent)
  $graphics.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(37, 99, 235))), 0, 0, 15, 15)
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 2
  $graphics.DrawLine($pen, 4, 5, 11, 5)
  $graphics.DrawLine($pen, 4, 10, 11, 10)
  $graphics.FillEllipse([System.Drawing.Brushes]::White, 3, 3, 4, 4)
  $graphics.FillEllipse([System.Drawing.Brushes]::White, 9, 8, 4, 4)
  $graphics.Dispose()
  [System.Drawing.Icon]::FromHandle($bitmap.GetHicon())
}

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = New-TrayIcon
$notifyIcon.Text = 'flex-patchbay'

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add('Open settings')
$openItem.add_Click({ Send-TrayLine 'open' })
$statusItem = $menu.Items.Add('Status')
$statusItem.add_Click({ Send-TrayLine 'status' })
$updateItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Update'
$updateItem.Visible = $false
$updateItem.add_Click({ Send-TrayLine 'update' })
[void]$menu.Items.Add($updateItem)
$restartItem = $menu.Items.Add('Restart')
$restartItem.add_Click({ Send-TrayLine 'restart' })
$autostartItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Start with Windows'
$autostartItem.Enabled = $false
$autostartItem.add_Click({
  if ($autostartItem.Checked) { Send-TrayLine 'autostart off' } else { Send-TrayLine 'autostart on' }
})
[void]$menu.Items.Add($autostartItem)
[void]$menu.Items.Add('-')
$quitItem = $menu.Items.Add('Quit')
$quitItem.add_Click({ Send-TrayLine 'quit' })
$menu.add_Opening({ Send-TrayLine 'menu' })
$notifyIcon.ContextMenuStrip = $menu
$notifyIcon.add_MouseDoubleClick({ Send-TrayLine 'open' })
$notifyIcon.Visible = $true

$stdin = New-Object System.IO.StreamReader ([Console]::OpenStandardInput())
$script:pending = $stdin.ReadLineAsync()

function Stop-Tray {
  $notifyIcon.Visible = $false
  $notifyIcon.Dispose()
  [System.Windows.Forms.Application]::Exit()
}

function Read-ServiceLine([string]$line) {
  switch ($line) {
    'autostart on' { $autostartItem.Enabled = $true; $autostartItem.Checked = $true; $autostartItem.Text = 'Start with Windows' }
    'autostart off' { $autostartItem.Enabled = $true; $autostartItem.Checked = $false; $autostartItem.Text = 'Start with Windows' }
    'autostart unavailable' { $autostartItem.Enabled = $false; $autostartItem.Checked = $false; $autostartItem.Text = 'Start with Windows (needs npm i -g)' }
    'update none' { $updateItem.Visible = $false }
    default {
      if ($line -match '^update (\\d+\\.\\d+\\.\\d+)$') { $updateItem.Text = "Update to $($Matches[1])"; $updateItem.Visible = $true }
    }
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$timer.add_Tick({
  while ($script:pending.IsCompleted) {
    if ($script:pending.IsFaulted -or $null -eq $script:pending.Result) {
      $timer.Stop()
      Stop-Tray
      return
    }
    Read-ServiceLine $script:pending.Result
    $script:pending = $stdin.ReadLineAsync()
  }
})
$timer.Start()
Send-TrayLine 'ready'
[System.Windows.Forms.Application]::Run()
`;

export { composeTrayScript, TRAY_SCRIPT };
