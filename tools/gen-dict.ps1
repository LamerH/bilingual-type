# Generates sharded offline EN-ZH seed dictionary: dict/<a-z>.json
# Source list: tools/dict-seed.tsv  (word<TAB>phonetic<TAB>zh). Extend the TSV and re-run to grow the dictionary.
param([string]$Root = (Split-Path -Parent $PSScriptRoot))
$seed = Join-Path $Root 'tools\dict-seed.tsv'
$out = Join-Path $Root 'dict'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$shards = @{}
foreach ($line in [System.IO.File]::ReadAllLines($seed, [System.Text.Encoding]::UTF8)) {
  if (-not $line.Trim() -or $line.StartsWith('#')) { continue }
  $p = $line.Split("`t")
  if ($p.Length -lt 3) { continue }
  $w = $p[0].Trim().ToLower()
  $k = $w.Substring(0,1)
  if ($k -notmatch '^[a-z]$') { continue }
  if (-not $shards.ContainsKey($k)) { $shards[$k] = [ordered]@{} }
  $shards[$k][$w] = @($p[1].Trim(), $p[2].Trim())
}
foreach ($c in [char[]]'abcdefghijklmnopqrstuvwxyz') {
  $k = [string]$c
  $obj = if ($shards.ContainsKey($k)) { $shards[$k] } else { @{} }
  $json = $obj | ConvertTo-Json -Compress -Depth 4
  if (-not $json -or $json -eq 'null') { $json = '{}' }
  [System.IO.File]::WriteAllText((Join-Path $out "$k.json"), $json, (New-Object System.Text.UTF8Encoding($false)))
}
$total = ($shards.Values | ForEach-Object { $_.Count } | Measure-Object -Sum).Sum
Write-Host "Generated 26 shards, $total entries."
