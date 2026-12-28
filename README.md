# 웹 TTS 중계

송신 페이지에서 텍스트를 보내면, 수신 페이지가 열려 있는 PC의 브라우저가 즉시 음성으로 읽어줍니다.

```
[송신 페이지] --POST /api/send--> [Node 서버] --SSE /events--> [수신 페이지] --Web Speech API--> 🔊
```

- 서버는 텍스트만 중계하고, 음성 합성은 **수신 PC 브라우저**에서 수행합니다 (별도 TTS 비용/API 키 불필요).
- 외부 패키지 없이 Node 18+ 만 있으면 동작합니다.

## 실행

```bash
cd tts-relay
node server.js            # 기본 포트 3000
PORT=8080 node server.js   # 포트 변경
```

| 페이지 | 주소 | 용도 |
|---|---|---|
| 송신 | `http://서버주소:3000/send` | 텍스트 입력 후 Enter로 전송 |
| 수신 | `http://서버주소:3000/receive` | 소리를 낼 PC에서 열고 **▶ 수신 시작** 클릭 |

1. 수신 PC에서 `/receive`를 열고 채널(기본 `1ch`)을 확인한 뒤 **수신 시작**을 한 번 누릅니다. 브라우저 자동재생 정책 때문에 이 클릭이 반드시 필요합니다.
2. 송신 PC/스마트폰에서 `/send`를 열고 같은 채널로 텍스트를 보내면 바로 읽어줍니다.
3. 송신 페이지 상단에 현재 접속 중인 수신자 수가 표시됩니다.

## 기능

- **채널 선택**: 채널은 `1ch`~`5ch` 다섯 개로 고정되어 있고, 수신/송신 페이지에서 버튼으로 고릅니다(여러 개 동시 선택 가능). 수신은 선택한 채널을 한 페이지에서 구독하고(내역에 `[채널]` 표시), 송신은 선택한 모든 채널에 동시에 보냅니다. 두 채널을 모두 구독한 수신자에게는 한 번만 전달됩니다. 수신 중에는 채널 선택이 잠기며, 바꾸려면 수신 종료 후 다시 시작하세요.
- **채널별 접속 현황(송신 페이지)**: 1ch~5ch 박스마다 수신자 수, 송신자 수, 송신자 이름을 표시하고, 내가 선택한 채널은 파란 테두리로 강조됩니다. 송신 페이지에서 이름을 입력하면(선택) 다른 송신자 화면에 이름이 표시됩니다.
- **즉시 출력 옵션**: "재생 중인 음성 끊고 즉시 출력"을 켜면 대기열을 비우고 바로 읽습니다. **■ 중지**는 수신 측 재생을 멈춥니다.
- **수신 설정**: 속도/음높이/볼륨 조절, 음성 테스트(한국어 음성은 자동 선택), 음소거(내역만 표시). 설정은 브라우저에 저장됩니다.
- **자동 재연결**: 네트워크가 끊겨도 SSE가 자동으로 다시 연결됩니다.
- **긴 문장 처리**: 문장 단위로 나눠 읽어 Chrome의 긴 발화 끊김 문제를 피합니다.

## 환경변수

| 이름 | 기본값 | 설명 |
|---|---|---|
| `PORT` | 3000 | 포트 |
| `MAX_LEN` | 500 | 1회 전송 최대 글자 수 |
| `RATE_PER_MIN` | 60 | IP당 분당 전송 횟수 제한 |
| `TRUST_PROXY` | (없음) | `1`이면 리버스 프록시의 `X-Forwarded-For`를 클라이언트 IP로 사용 |

## 외부 시스템에서 전송 (API)

```bash
curl -X POST http://서버주소:3000/api/send \
  -H 'Content-Type: application/json' \
  -d '{"channel":"1ch","text":"안녕하세요","interrupt":false}'
# 여러 채널 동시 전송: "channel":"1ch,2ch" 또는 "channels":["1ch","2ch"]
# -> {"ok":true,"delivered":1}   (delivered = 전달된 수신자 수)

# 재생 중지 신호
curl -X POST http://서버주소:3000/api/send -H 'Content-Type: application/json' \
  -d '{"channel":"1ch","action":"stop"}'
```

## 인터넷에 공개할 때

- 별도 인증이 없으므로 **채널 이름이 곧 비밀번호**입니다. 추측하기 어려운 채널 이름(예: `office-7f3k29`)을 쓰고, HTTPS로 서비스하세요. 주소와 채널을 아는 누구나 수신 PC에서 소리를 낼 수 있습니다.
- nginx 뒤에 둘 때는 SSE를 위해 버퍼링을 꺼야 합니다.
  ```nginx
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Connection '';
    proxy_buffering off;
    proxy_read_timeout 1h;
    proxy_set_header X-Forwarded-For $remote_addr;
  }
  ```
  (이 경우 `TRUST_PROXY=1` 설정)
- 서버는 메모리에서만 중계하며 메시지를 저장하지 않습니다. 수신자가 접속하지 않은 동안 보낸 메시지는 전달되지 않습니다.

## 알아둘 점

- 한국어 음성은 수신 PC에 설치된 음성 중에서 자동 선택되며 품질은 PC마다 다릅니다. Windows Chrome/Edge는 기본 한국어 음성이 있고, Edge는 "Natural" 계열 고품질 음성이 목록에 보이는 경우가 많습니다.
- 수신 탭은 닫지 말고 열어 두세요(다른 창 뒤에 있거나 최소화해도 대체로 동작하지만, 브라우저의 절전 정책에 따라 지연될 수 있음).
- PC가 잠자기 모드로 들어가면 연결이 끊기므로 상시 사용 시 절전 해제를 권장합니다.

## GitHub로 배포하기

GitHub Pages는 정적 호스팅이라 이 중계 서버(SSE)를 실행할 수 없습니다. 저장소를 GitHub에 올린 뒤 Node/Docker를 실행할 수 있는 호스팅에 연결하세요.

```bash
git init && git add . && git commit -m "TTS relay"
git branch -M main
git remote add origin https://github.com/<계정>/<저장소>.git
git push -u origin main
```

- **CI**: `.github/workflows/ci.yml`이 push/PR마다 문법 검사와 스모크 테스트(`node test/smoke.js`)를 실행합니다.
- **Docker 이미지**: `main`에 push하면 `ghcr.io/<계정>/<저장소>:latest`로 자동 빌드·게시됩니다. 어디서든 `docker run -p 3000:3000 ghcr.io/<계정>/<저장소>:latest`로 실행할 수 있습니다.
- **Render**: Render에서 *New > Blueprint*로 이 저장소를 선택하면 `render.yaml`대로 배포되고, push할 때마다 자동 재배포됩니다. (무료 플랜은 유휴 시 잠들 수 있어 상시 수신에는 유료 플랜을 권장합니다.)
- Railway, Fly.io 등도 Dockerfile을 그대로 사용할 수 있습니다. 헬스체크 경로는 `/healthz`입니다.

## 채널 수/이름 바꾸기

채널은 `server.js` 상단의 `CHANNEL_LIST`와 `public/send.html`, `public/receive.html`의 `CHANNELS` 배열 세 곳에 정의되어 있습니다. 이름이나 개수를 바꾸려면 세 곳을 같게 수정하세요(영문/숫자/-/_ 1~32자).
