$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$project = Join-Path $PSScriptRoot 'RoomRise.Uwp\RoomRise.Uwp.csproj'
$out = Join-Path $PSScriptRoot 'artifacts'
$web = Join-Path $PSScriptRoot 'RoomRise.Uwp\Assets\Web'
$packageDir = Join-Path $PSScriptRoot 'RoomRise.Uwp\AppPackages'

Push-Location $root
try {
  pnpm install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { throw 'pnpm install failed' }
  pnpm build
  if ($LASTEXITCODE -ne 0) { throw 'RoomRise web build failed' }
  if (Test-Path $web) { Remove-Item $web -Recurse -Force }
  New-Item $web -ItemType Directory -Force | Out-Null
  Copy-Item (Join-Path $root 'dist\*') $web -Recurse -Force

  if (Test-Path $out) { Remove-Item $out -Recurse -Force }
  New-Item $out -ItemType Directory -Force | Out-Null
  if (Test-Path $packageDir) { Remove-Item $packageDir -Recurse -Force }
  New-Item $packageDir -ItemType Directory -Force | Out-Null

  $msbuild = Get-Command msbuild.exe -ErrorAction SilentlyContinue
  if (-not $msbuild) { throw 'MSBuild was not found. Run from a Visual Studio Developer PowerShell with the UWP workload installed.' }
  & $msbuild.Source $project /restore /m /p:Configuration=Release /p:Platform=x64 /p:AppxBundle=Never /p:AppxPackageSigningEnabled=false /p:AppxPackageFormat=Msix "/p:AppxPackageDir=$packageDir\"
  if ($LASTEXITCODE -ne 0) { throw 'UWP MSBuild failed' }

  $package = Get-ChildItem $packageDir -Recurse -File | Where-Object { $_.Extension -in '.msix','.appx' -and $_.Name -notmatch 'Microsoft\.' } | Sort-Object Length -Descending | Select-Object -First 1
  if (-not $package) { throw "MSBuild completed but no app package was found under $packageDir" }
  $signedPackage = Join-Path $out ("RoomRise-Xbox-Dev" + $package.Extension)
  Copy-Item $package.FullName $signedPackage -Force

  $password = ConvertTo-SecureString ([Guid]::NewGuid().ToString('N')) -AsPlainText -Force
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=RoomRise Development' -FriendlyName 'RoomRise Xbox Development' -CertStoreLocation 'Cert:\CurrentUser\My' -KeyExportPolicy Exportable -KeyLength 2048 -HashAlgorithm SHA256
  $pfx = Join-Path $env:TEMP 'RoomRise-Dev.pfx'
  Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $password | Out-Null
  $publicCert = Join-Path $out 'RoomRise-Dev.cer'
  Export-Certificate -Cert $cert -FilePath $publicCert | Out-Null
  $plainPassword = [System.Net.NetworkCredential]::new('', $password).Password

  $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $signtool) { throw 'Windows SDK SignTool was not found.' }
  & $signtool.FullName sign /fd SHA256 /f $pfx /p $plainPassword $signedPackage
  if ($LASTEXITCODE -ne 0) { throw 'Package signing failed' }

  # Include the framework dependency packages emitted by UWP packaging where available.
  $deps = Get-ChildItem $packageDir -Recurse -File | Where-Object { $_.Extension -in '.appx','.msix' -and $_.FullName -ne $package.FullName }
  foreach ($dep in $deps) { Copy-Item $dep.FullName $out -Force }
  Write-Host "Signed development package: $signedPackage"
  Write-Host "Development certificate (install/trust on Xbox before sideload): $publicCert"
}
finally { Pop-Location }
