#!/usr/bin/env bash
# Build the final demo video from the Playwright recording (video/*.webm).
# Output: video/demo.mp4 (H.264, 1280x720, burned-in English captions).
set -euo pipefail
cd "$(dirname "$0")/.."
RAW=$(ls video/*.webm | head -1)
FONT=$(fc-match -f '%{file}' "Noto Sans:weight=bold" 2>/dev/null || echo /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf)
FONT_R=$(fc-match -f '%{file}' "Noto Sans" 2>/dev/null || echo /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf)
mkdir -p video/build

# 1) Speed up the wallet-pricing wait (28s-56s -> 3.5x), keep the rest at 1x.
ffmpeg -v error -y -i "$RAW" -filter_complex \
  "[0:v]trim=0:28,setpts=PTS-STARTPTS[v1];[0:v]trim=28:56,setpts=(PTS-STARTPTS)/3.5[v2];[0:v]trim=56,setpts=PTS-STARTPTS[v3];[v1][v2][v3]concat=n=3:v=1:a=0,fps=30,format=yuv420p[v]" \
  -map "[v]" -c:v libx264 -preset medium -crf 20 video/build/main.mp4

# 2) Title + end cards (3s each).
ffmpeg -v error -y -f lavfi -i color=c=0x0a0e13:s=1280x720:d=3:r=30 \
  -vf "drawtext=fontfile=$FONT:text='Solana Narrative Rotation':fontsize=54:fontcolor=0xe6edf3:x=(w-text_w)/2:y=280,drawtext=fontfile=$FONT:text='Weekly':fontsize=54:fontcolor=0x14f195:x=(w-text_w)/2:y=345,drawtext=fontfile=$FONT_R:text='CoinGecko Long Tail hackathon · Analytics, Data & Media':fontsize=24:fontcolor=0x8b9bb0:x=(w-text_w)/2:y=430" \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p video/build/title.mp4
ffmpeg -v error -y -f lavfi -i color=c=0x0a0e13:s=1280x720:d=3:r=30 \
  -vf "drawtext=fontfile=$FONT:text='Data powered by CoinGecko':fontsize=40:fontcolor=0xe6edf3:x=(w-text_w)/2:y=300,drawtext=fontfile=$FONT_R:text='Open source — demo and repository links in the description':fontsize=23:fontcolor=0x8b9bb0:x=(w-text_w)/2:y=370" \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p video/build/end.mp4

# 3) Captions (timed to title+main timeline).
cat > video/build/captions.srt <<'SRT'
1
00:00:03,200 --> 00:00:09,500
Twelve Solana narratives, tracked as market-cap indices from CoinGecko category data.

2
00:00:09,500 --> 00:00:16,000
Share is measured against the ex-SOL, ex-stablecoin ecosystem index. SOL is the benchmark.

3
00:00:16,000 --> 00:00:24,000
This week capital rotated into RWA: share +1.98pp to 37.2%, breadth 62% — while the index fell 8.1%.

4
00:00:24,000 --> 00:00:30,000
Every basket opens into constituents, movers, coverage and relative strength vs SOL.

5
00:00:30,000 --> 00:00:38,000
Wallet lens: paste any Solana address. Holdings are read on-chain, priced with CoinGecko.

6
00:00:38,000 --> 00:00:45,000
Narrative exposure, computed live: 59% stablecoins, 18% DeFi, 18% DEX.

7
00:00:45,000 --> 00:00:50,500
Methodology and every endpoint are listed on the page. Data powered by CoinGecko.
SRT

# 4) Concat cards + main, burn captions.
ffmpeg -v error -y -i video/build/title.mp4 -i video/build/main.mp4 -i video/build/end.mp4 \
  -filter_complex "[0:v][1:v][2:v]concat=n=3:v=1:a=0,subtitles=video/build/captions.srt:force_style='FontName=Noto Sans,FontSize=19,PrimaryColour=&H00FFFFFF,OutlineColour=&H90000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=26'[v]" \
  -map "[v]" -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart video/demo.mp4

ffprobe -v error -show_entries format=duration,size -of default=noprint_wrappers=1 video/demo.mp4
