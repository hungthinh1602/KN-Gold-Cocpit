# Dua web len Internet qua Cloudflare Tunnel (HTTPS, khong mo cong tren VPS) - DUA-LEN-ONLINE.bat goi.
# Can: ten mien da dua vao Cloudflare + 1 tunnel tao tren dashboard Cloudflare (lay token).
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $root ".env"
$cauHinh = Join-Path $root "server\data\cau-hinh.env"

function Set-EnvLine($file, $key, $value) {
  $lines = @()
  if (Test-Path $file) { $lines = @(Get-Content $file -Encoding UTF8) }
  $found = $false
  $out = foreach ($l in $lines) {
    if ($l -match "^\s*#?\s*$key\s*=") { if (-not $found) { $found = $true; "$key=$value" } } else { $l }
  }
  if (-not $found) { $out = @($out) + "$key=$value" }
  Set-Content -Path $file -Value $out -Encoding UTF8
}

Write-Host ""
Write-Host "=== 1. Thong tin ===" -ForegroundColor Yellow
Write-Host "Mo Cloudflare dashboard > Zero Trust > Networks > Tunnels > Create a tunnel > Cloudflared > Windows."
Write-Host "Copy dong lenh co dang:  cloudflared.exe service install eyJhIjoi....  roi dan vao day (dan ca dong cung duoc)."
$raw = Read-Host "Token tunnel"
$token = ($raw -split "\s+" | Where-Object { $_ -match "^eyJ" } | Select-Object -First 1)
if (-not $token) { throw "Khong thay token (chuoi bat dau bang eyJ...)" }
$hostName = (Read-Host "Ten mien cua web, vi du app.kncoffeetrading.com").Trim().ToLower() -replace "^https?://", "" -replace "/.*$", ""
if ($hostName -notmatch "^[a-z0-9.-]+\.[a-z]{2,}$") { throw "Ten mien khong hop le: $hostName" }

$port = "8787"
if (Test-Path $cauHinh) { $m = Select-String -Path $cauHinh -Pattern "^PORT=(\d+)" | Select-Object -First 1; if ($m) { $port = $m.Matches[0].Groups[1].Value } }
Write-Host "Server Node dang dung cong $port. Tren Cloudflare, muc Public Hostname dat:  $hostName  ->  HTTP  localhost:$port" -ForegroundColor Cyan

Write-Host ""
Write-Host "=== 2. Cai cloudflared (dich vu Windows, tu chay khi khoi dong) ===" -ForegroundColor Yellow
$exe = @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) {
  $msi = Join-Path $env:TEMP "cloudflared-windows-amd64.msi"
  Write-Host "Tai cloudflared tu GitHub (ban chinh thuc cua Cloudflare) ..."
  Invoke-WebRequest "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.msi" -OutFile $msi -UseBasicParsing
  Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /quiet /norestart" -Wait
  $exe = @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $exe) { throw "Cai cloudflared khong thanh cong" }
}
& $exe --version
if (Get-Service cloudflared -ErrorAction SilentlyContinue) {
  Write-Host "Dich vu cloudflared da co - cai lai voi token moi ..."
  & $exe service uninstall | Out-Null
  Start-Sleep 2
}
& $exe service install $token
Start-Sleep 3
Get-Service cloudflared | Format-Table Name, Status -AutoSize

Write-Host ""
Write-Host "=== 3. Cau hinh server cho ban online ===" -ForegroundColor Yellow
Set-EnvLine $envFile "PUBLIC_URL" "https://$hostName"
Set-EnvLine $envFile "HOST" "127.0.0.1"
Set-EnvLine $cauHinh "WEBHOOK_PORT" "0"
Write-Host "Da ghi PUBLIC_URL=https://$hostName, HOST=127.0.0.1 vao .env; tat cong 80 rieng (webhook di qua https)."

$pw = Join-Path $root "server\data\web_password.txt"
if (Test-Path $pw) {
  $a = Read-Host "Tat mat khau chung cu (web_password.txt)? Tu nay chi dang nhap bang Gmail/tai khoan rieng. [Y/n]"
  if ($a -notmatch "^[nN]") { Rename-Item $pw "web_password.txt.da-tat" -Force; Write-Host "Da tat (doi ten thanh web_password.txt.da-tat - doi lai ten de bat lai)." }
}

Write-Host ""
Write-Host "=== 4. Dong cong 80 / 8787 / 8788 tren tuong lua (truy cap chi con qua Cloudflare) ===" -ForegroundColor Yellow
$rules = Get-NetFirewallRule -Direction Inbound -Action Allow -Enabled True -ErrorAction SilentlyContinue | Where-Object {
  $f = $_ | Get-NetFirewallPortFilter -ErrorAction SilentlyContinue
  $f -and ($f.LocalPort | Where-Object { $_ -in @("80", "8787", "8788") })
}
if ($rules) {
  $rules | Format-Table DisplayName, @{n = "Port"; e = { ($_ | Get-NetFirewallPortFilter).LocalPort } } -AutoSize
  $a = Read-Host "Tat cac luat tren? (Remote Desktop khong bi anh huong) [Y/n]"
  if ($a -notmatch "^[nN]") { $rules | Disable-NetFirewallRule; Write-Host "Da tat. Muon mo lai: Windows Defender Firewall > Inbound Rules > Enable." }
} else { Write-Host "Khong co luat nao mo cac cong nay." }

Write-Host ""
Write-Host "XONG. Viec con lai:" -ForegroundColor Green
Write-Host " - Chay lai server: deploy\CHAY.bat"
Write-Host " - Mo https://$hostName tren dien thoai de kiem tra"
Write-Host " - Webhook TradingView doi sang: https://$hostName/webhook?token=<token cu>"
Write-Host " - Google Cloud Console > OAuth Client: them Authorized JavaScript origin https://$hostName"
