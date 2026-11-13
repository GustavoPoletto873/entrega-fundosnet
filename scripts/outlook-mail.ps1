# Cria (rascunho), exibe ou envia um e-mail pelo Outlook clássico via COM.
# Recebe o caminho de um JSON: { para[], cc[], assunto, corpoHtml, anexos[], modo: rascunho|exibir|enviar }
param([Parameter(Mandatory = $true)][string]$Payload)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$p = Get-Content -LiteralPath $Payload -Raw -Encoding UTF8 | ConvertFrom-Json
$ol = New-Object -ComObject Outlook.Application
$m = $ol.CreateItem(0)
if ($p.para) { $m.To = (@($p.para) -join '; ') }
if ($p.cc) { $m.CC = (@($p.cc) -join '; ') }
$m.Subject = [string]$p.assunto

# remetente: usa a conta do perfil com esse endereço; senão "enviar em nome de" (exige permissão na caixa)
if ($p.remetente) {
  $conta = $null
  foreach ($c in $ol.Session.Accounts) { if ($c.SmtpAddress -ieq [string]$p.remetente) { $conta = $c } }
  if ($conta) { $m.SendUsingAccount = $conta } else { $m.SentOnBehalfOfName = [string]$p.remetente }
}

# abrir o inspector faz o Outlook inserir a assinatura padrão no HTMLBody
$null = $m.GetInspector
$assinatura = [string]$m.HTMLBody
$corpo = "<div style='font-family:Calibri,Arial,sans-serif;font-size:11pt'>" + [string]$p.corpoHtml + "</div><br>"
$re = [regex]'(<body[^>]*>)'
if ($re.IsMatch($assinatura)) {
  $m.HTMLBody = $re.Replace($assinatura, { param($x) $x.Value + $corpo }, 1)
} else {
  $m.HTMLBody = $corpo + $assinatura
}

foreach ($a in @($p.anexos)) {
  if (-not (Test-Path -LiteralPath $a)) { throw "Anexo não encontrado: $a" }
  [void]$m.Attachments.Add([string]$a)
}

switch ([string]$p.modo) {
  'enviar' { $m.Send(); Write-Output 'ENVIADO' }
  'exibir' { $m.Display(); Write-Output 'EXIBIDO' }
  default { $m.Save(); Write-Output 'RASCUNHO' }
}
