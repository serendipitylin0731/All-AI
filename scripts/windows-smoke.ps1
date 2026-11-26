param([Parameter(Mandatory=$true)][string]$AllAIExe)
$ErrorActionPreference = 'Stop'
$RunDir = Join-Path ([IO.Path]::GetTempPath()) ('allai-smoke-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $RunDir | Out-Null
$TestProcess = $null
try {
    $BinaryPath = Join-Path $RunDir 'allai.exe'
    Copy-Item -LiteralPath $AllAIExe -Destination $BinaryPath
    $LogPath = Join-Path $RunDir 'stdout.log'
    $ErrorPath = Join-Path $RunDir 'stderr.log'
    $DataPath = Join-Path $RunDir 'data'
    $TestProcess = Start-Process -FilePath $BinaryPath -ArgumentList @('serve', '--data-dir', $DataPath, '--listen', '127.0.0.1:18993') -WorkingDirectory $RunDir -RedirectStandardOutput $LogPath -RedirectStandardError $ErrorPath -PassThru
    $KeyMatch = $null
    for ($Attempt = 0; $Attempt -lt 40; $Attempt++) {
        Start-Sleep -Milliseconds 200
        if (Test-Path $LogPath) {
            $LogText = Get-Content $LogPath -Raw
            if ($LogText) { $KeyMatch = [regex]::Match($LogText, '#connect=([a-f0-9]{64})'); if ($KeyMatch.Success) { break } }
        }
        if ($TestProcess.HasExited) { throw ('AllAI exited: ' + (Get-Content $ErrorPath -Raw)) }
    }
    if (!$KeyMatch -or !$KeyMatch.Success) { throw 'AllAI did not become ready' }
    $AuthHeaders = @{ Authorization = 'Bearer ' + $KeyMatch.Groups[1].Value }
    $Status = Invoke-RestMethod -Uri 'http://127.0.0.1:18993/api/status' -Headers $AuthHeaders
    if ($Status.os -ne 'windows') { throw 'Not running a native Windows binary' }
    Write-Output ('Windows API: ' + $Status.version + ' ' + $Status.os + '/' + $Status.arch)
    $RequestBody = @{deviceId='local'; cwd=$RunDir; cols=100; rows=25} | ConvertTo-Json
    $TerminalInfo = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:18993/api/terminals' -Headers $AuthHeaders -ContentType 'application/json' -Body $RequestBody
    $Socket = [Net.WebSockets.ClientWebSocket]::new()
    $Socket.Options.SetRequestHeader('Authorization', $AuthHeaders.Authorization)
    $Socket.ConnectAsync([Uri]('ws://127.0.0.1:18993/api/terminals/' + $TerminalInfo.id + '/stream'), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    $InputBody = @{type='input';data=("Write-Output ('windows'+(21*2))" + [char]13)} | ConvertTo-Json -Compress
    $Bytes = [Text.Encoding]::UTF8.GetBytes($InputBody)
    $Socket.SendAsync([ArraySegment[byte]]::new($Bytes), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    $ReadCancel = [Threading.CancellationTokenSource]::new(12000)
    $Output = ''
    try {
        while (!$Output.Contains('windows42')) {
            $Buffer = New-Object byte[] 65536
            $Received = $Socket.ReceiveAsync([ArraySegment[byte]]::new($Buffer), $ReadCancel.Token).GetAwaiter().GetResult()
            $Frame = [Text.Encoding]::UTF8.GetString($Buffer, 0, $Received.Count) | ConvertFrom-Json
            if ($Frame.type -eq 'output') { $Output += [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Frame.data)) }
        }
        Write-Output 'Windows ConPTY: command execution verified (windows42)'
    } finally { $Socket.Dispose(); $ReadCancel.Dispose() }
    Invoke-RestMethod -Method Delete -Uri ('http://127.0.0.1:18993/api/terminals/' + $TerminalInfo.id) -Headers $AuthHeaders | Out-Null
} finally {
    if ($TestProcess -and !$TestProcess.HasExited) { Stop-Process -Id $TestProcess.Id -Force }
    Remove-Item -LiteralPath $RunDir -Recurse -Force -ErrorAction SilentlyContinue
}
