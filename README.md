# 에이전트 하네스 엔지니어링 따라하기: 예제코드

위키독스 책 [에이전트 하네스 엔지니어링 따라하기](https://wikidocs.net/book/22840)의 실습 코드입니다. 오픈소스 코딩 에이전트 [Oh My Pi](https://github.com/can1357/oh-my-pi)를 분석하고, 핵심 기술을 직접 구현해 나만의 코딩 에이전트 **MiniHarness**를 v0.1에서 v1.0까지 발전시킵니다.

<img src="cover/book-cover.png" alt="에이전트 하네스 엔지니어링 따라하기 표지" width="240">

> 책을 집필하면서 장 단위로 코드를 추가합니다. 지금은 20장까지 들어 있습니다.

## 준비

- [Bun](https://bun.sh) 1.4.4 이상
- OpenAI 또는 OpenAI 호환 API (사용료가 발생할 수 있습니다)
- Docker: 실행 격리와 벤치마크 실습에 사용
- Python: 실험 결과 분석에 사용

29장의 로컬 모델 실습을 제외하면 GPU는 없어도 됩니다.

```bash
git clone https://github.com/ady95/agent-harness-engineering-tutorial.git
cd agent-harness-engineering-tutorial
cp .env.example .env
```

`.env`에 API 주소, 키, 모델 이름을 채웁니다. API는 Responses API를 지원해야 합니다.

## 01장: 같은 모델, 다른 하네스 비교하기

```bash
docker build -t harness-book:19.9.0 benchmarks/docker
bun benchmarks/check-tasks.ts                              # 과제 점검 (API를 호출하지 않음)
bun benchmarks/run.ts --repeat 1 --out results.jsonl       # 과제 8개 × 하네스 3개
bun benchmarks/summarize.ts results.jsonl
```

측정 조건과 결과는 [reports/ch01](reports/ch01)에 있습니다.

## 03장: 첫 코딩 작업 맡기기

```bash
cp -r chapters/ch03/library ~/omp-practice               # 실습용 프로젝트. 이 폴더에서 omp를 실행한다
bun chapters/ch03/read-session.ts <세션 파일>            # 세션 기록을 모델 호출 단위의 표로 보기
```

실행 기록은 [reports/ch03](reports/ch03)에 있습니다.

## 04장: Oh My Pi 소스 읽기

```bash
bun chapters/ch04/import-graph.ts ~/oh-my-pi                       # 패키지 사이의 의존 관계 세기
git -C ~/oh-my-pi apply "$PWD/chapters/ch04/trace.patch"           # v19.9.0 소스에 추적 출력 넣기
```

실행 기록과 비교 결과는 [reports/ch04](reports/ch04)에 있습니다. `trace.patch`는 Oh My Pi(MIT 라이선스)의 소스에 적용하는 패치입니다.

## 05장: 첫 MiniHarness와 기준선

```bash
bun chapters/ch05/tool-call.ts                                     # 도구 호출 한 번을 단계별로 보기
bun test ./mini-harness/tests                                      # 가짜 모델로 하는 테스트 (API를 호출하지 않음)
cp -r chapters/ch03/library ~/mini-practice
bun mini-harness/src/cli.ts --cwd ~/mini-practice "연체료 버그를 고쳐 주세요."
bun benchmarks/run.ts --harness h0 --repeat 5 --out h0.jsonl       # 기준선 측정
bun chapters/ch05/repeat.ts                                        # 반복 횟수에 따른 불확실성 계산
```

MiniHarness는 허락을 구하지 않고 파일을 고칩니다. 복사본에서 실행하세요. 측정 결과는 [reports/ch05](reports/ch05)에 있습니다.

## 06장: 모델 바꿔 끼우기

```bash
bun chapters/ch06/stream.ts                                        # 첫 글자가 오는 시간과 응답 중단
bun chapters/ch06/switch-model.ts                                  # 대화 하나를 세 모델 설정이 이어받기
bun chapters/ch06/cost.ts terra reports/ch05/h0.jsonl              # 측정 기록에 단가 적용하기
bun mini-harness/src/cli.ts --models mini-harness/models.json --model sol --cwd ~/mini-practice "연체료 버그를 고쳐 주세요."
```

모델의 주소, 지원 기능, 단가는 [mini-harness/models.json](mini-harness/models.json)에 적습니다. 측정 결과는 [reports/ch06](reports/ch06)에 있습니다.

## 07장: 멈추고, 이어 가고, 끼어들기

```bash
bun chapters/ch07/interrupt.ts                                     # 도구 실행 중에 멈췄다가 이어 가기, 도중 지시
bun chapters/ch07/repeat.ts                                        # 같은 행동을 되풀이할 때의 알림
bun mini-harness/src/cli.ts --chat --cwd ~/mini-practice           # 대화 모드. Ctrl+C로 멈추고 /continue로 이어 간다
```

`--max-tokens`와 `--max-cost`로 한도를 정할 수 있습니다. 측정 결과는 [reports/ch07](reports/ch07)에 있습니다.

## 08장: 도구를 안전하게 실행하기

```bash
bun chapters/ch08/parallel.ts                                      # 이어진 읽기만 함께 실행하기. 모델을 부르지 않는다
bun mini-harness/src/cli.ts --approval read --cwd ~/mini-practice "README의 오타를 고쳐 주세요."  # 쓰기도 물어보기
bun experiments/e01-tool-description/run.ts --repeat 3 --out e01.jsonl   # 실험 E01. 모델을 432번 부른다
bun experiments/e01-tool-description/summarize.ts e01.jsonl
```

이제 코드를 실행하는 도구는 기본으로 허락을 구합니다. 화면이 없는 곳에서는 실행하지 않으므로, 격리된 환경에서 자동으로 돌릴 때는 `--approval all`을 지정하세요. 결과는 [reports/ch08](reports/ch08)에 있습니다.

## 09장: 큰 저장소에서 코드 찾기

```bash
git clone --depth 1 --branch v19.9.0 https://github.com/can1357/oh-my-pi ~/oh-my-pi   # 살펴볼 저장소
bun chapters/ch09/explore.ts --repo ~/oh-my-pi --repeat 1          # v0.1과 v0.2의 탐색 도구 비교
bun chapters/ch09/formats.ts --repo ~/oh-my-pi                     # 검색 결과 형식별 토큰 수
```

이제 에이전트는 `find_files`, `search_text`, `read_file`로 코드를 찾습니다. Git이 있으면 `.gitignore`를 따릅니다. 결과는 [reports/ch09](reports/ch09)에 있습니다.

## 10장: 필요한 부분만 고치기

```bash
bun mini-harness/src/cli.ts --edit patch --cwd ~/mini-practice "연체료 버그를 고쳐 주세요."   # replace(기본값), patch, write
bun benchmarks/edits/run.ts --repeat 1 --out edits.jsonl           # 편집만 따로 재는 문제 12개
bun benchmarks/edits/summarize.ts edits.jsonl
bun chapters/ch10/recover.ts --repeat 1                            # 오류 안내에 따라 실패에서 회복하는지
```

결과는 [reports/ch10](reports/ch10)에 있습니다.

## 11장: 오래된 수정을 막는 Hashline

```bash
bun mini-harness/src/cli.ts --edit hashline --cwd ~/mini-practice "연체료 버그를 고쳐 주세요."   # 기본값은 replace
bun benchmarks/edits/run.ts --cases all --mode replace --mode hashline --repeat 1 --out edits.jsonl   # 실험 E02
bun benchmarks/edits/stale.ts --mode line-number --mode hashline --repeat 1 --out stale.jsonl         # 읽은 뒤 파일이 바뀐 상황
bun add --no-save @oh-my-pi/pi-natives@19.9.0
bun chapters/ch11/omp-engine.ts                                    # Oh My Pi의 편집 엔진을 직접 호출. 모델을 부르지 않는다
```

`line-number`와 `line-hash`는 비교용입니다. 실제 작업에는 쓰지 마세요. 결과는 [reports/ch11](reports/ch11)에 있습니다.

## 12장: 명령 실행하고 제어하기

```bash
bun mini-harness/src/cli.ts --cwd ~/mini-practice "테스트를 실행하고 결과를 알려 주세요."   # a를 누르면 같은 명령은 다시 묻지 않는다
bun chapters/ch12/kill.ts                                          # 종료 방법에 따라 남는 프로세스 세기. 모델을 부르지 않는다
```

아래 두 실험은 모델이 만든 명령을 묻지 않고 실행하므로 컨테이너 안에서만 시작합니다.

```bash
mkdir -p out
docker run --rm --init -e HOME=/tmp --env-file .env -v "$PWD":/repo:ro -v "$PWD/out":/out harness-book:19.9.0 \
  bun /repo/chapters/ch12/dev-server.ts --repeat 1 --out /out/server.jsonl     # 개발 서버를 다루는 도구 비교
docker run --rm --init -e HOME=/tmp --env-file .env -v "$PWD":/repo:ro -v "$PWD/out":/out harness-book:19.9.0 \
  bun /repo/chapters/ch12/long-output.ts --repeat 1 --out /out/output.jsonl    # 긴 출력을 보여 주는 방법 비교
```

`run_tests` 도구는 `run_command`로 바뀌었습니다. 비밀로 보이는 환경 변수는 명령에 넘기지 않으며, 필요하면 `--pass-env 이름`으로 허용합니다. 결과는 [reports/ch12](reports/ch12)에 있습니다.

## 13장: 코드 구조를 이해하는 에이전트

```bash
(cd mini-harness && bun install)                                   # 13장부터 외부 패키지를 쓴다
bun chapters/ch13/compare.ts                                       # 텍스트, 구문 트리, 언어 서버로 찾은 결과 비교. 모델을 부르지 않는다
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --code lsp,ast "round 함수의 이름을 roundToUnit으로 바꿔 주세요."
```

`--code lsp`는 **작업할 프로젝트에 설치된** TypeScript(7 이상)의 언어 서버를 실행합니다. 믿을 수 있는 프로젝트에서만 켜세요.

아래 실험은 모델이 만든 명령을 묻지 않고 실행하므로 컨테이너 안에서만 시작합니다. `bun install`도 컨테이너와 같은 Linux에서 해야 합니다.

```bash
mkdir -p out
docker run --rm --init -e HOME=/tmp --env-file .env -v "$PWD":/repo:ro -v "$PWD/out":/out harness-book:19.9.0 \
  bun /repo/experiments/e03-signature-change/run.ts --repeat 1 --out /out/e03.jsonl     # 도구 조합 6개 × 과제 2개
bun experiments/e03-signature-change/summarize.ts out/e03.jsonl
```

결과는 [reports/ch13](reports/ch13)에 있습니다.

## 14장: 시스템 프롬프트와 프로젝트 지침

```bash
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --show-prompt      # 조립된 시스템 프롬프트 보기. 모델을 부르지 않는다
bun chapters/ch14/cache.ts --model terra --repeat 1 --out cache.jsonl   # 바뀌는 글의 자리와 입력 캐시
mkdir -p out
docker run --rm --init -e HOME=/tmp --env-file .env -v "$PWD":/repo:ro -v "$PWD/out":/out harness-book:19.9.0 \
  bun /repo/chapters/ch14/rules.ts --repeat 1 --out /out/rules.jsonl     # 지침을 전달하는 방법과 충돌
bun chapters/ch14/summarize.ts out/rules.jsonl cache.jsonl
```

프로젝트의 `AGENTS.md`와 `.agents/rules/*.md`를 읽습니다. 믿을 수 없는 저장소에서는 `--no-rules`를 붙이세요. 결과는 [reports/ch14](reports/ch14)에 있습니다.

## 15장: 컨텍스트 예산 관리

```bash
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --chat --context-budget 12000   # 대화 중 /context로 토큰이 쓰인 곳 보기
bun experiments/e04-context-amount/noise.ts --model terra --questions 10 --out noise.jsonl   # 필요 없는 글을 더 넣기
mkdir -p out
docker run --rm --init -e HOME=/tmp --env-file .env -v "$PWD":/repo:ro -v "$PWD/out":/out harness-book:19.9.0 \
  bun /repo/experiments/e04-context-amount/run.ts --model terra --repeat 1 --out /out/e04.jsonl   # 실험 E04. 약 7분
bun experiments/e04-context-amount/summarize.ts out/e04.jsonl noise.jsonl
bun benchmarks/run.ts --harness h0 --repeat 1 --out results.jsonl && bun chapters/ch15/usage.ts results.jsonl   # 항목별 사용량
```

`--context-budget`의 기본값은 어림으로 10만 토큰입니다. 넘으면 오래된 도구 결과부터 비우고, 모델은 `recall_result`로 다시 봅니다. 결과는 [reports/ch15](reports/ch15)에 있습니다.

## 16장: 긴 대화 압축하기

```bash
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --chat      # 대화 중 /compact로 앞의 대화 요약하기
mkdir -p out
docker run --rm --init -e HOME=/tmp --env-file .env -v "$PWD":/repo:ro -v "$PWD/out":/out harness-book:19.9.0 \
  bun /repo/experiments/e05-compaction-timing/run.ts --model terra --repeat 1 --out /out/e05.jsonl   # 실험 E05. 약 11분
bun experiments/e05-compaction-timing/summarize.ts out/e05.jsonl
```

대화가 `--context-budget`을 넘으면 도구 결과부터 비우고, 그래도 예산의 80% 아래로 줄지 않으면 앞부분을 요약합니다. 요약하지 않으려면 `--no-compact`를 붙이세요. 결과는 [reports/ch16](reports/ch16)에 있습니다.

## 17장: 세션을 넘어 기억하기

```bash
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --chat            # 대화 중 /back으로 앞의 요청 전으로 돌아가기
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --continue "이어서 해 주세요"   # 마지막 세션 잇기. 고르려면 --sessions와 --resume
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --memory "요청"    # 프로젝트 기억을 읽고 쓰기
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --memories         # 기억 목록

mkdir -p out
E06="docker run --rm --init -e HOME=/tmp --env-file .env -v $PWD:/repo:ro -v $PWD/out:/out harness-book:19.9.0 bun /repo/experiments/e06-project-memory"
$E06/interrupted.ts --repeat 1 --out /out/interrupted.jsonl                    # 강제로 끈 세션 잇기
$E06/failure.ts --repeat 1 --out /out/failure.jsonl                            # 실패한 방법 기억하기
$E06/run.ts --part sessions --model terra --repeat 1 --out /out/sessions.jsonl # 실험 E06, 여섯 세션. 약 10분
$E06/run.ts --part planted --model terra --repeat 1 --out /out/planted.jsonl   # 실험 E06, 맞거나 틀린 기억. 약 3분
bun experiments/e06-project-memory/summarize.ts out/sessions.jsonl             # planted.jsonl, failure.jsonl도 같은 방법으로
```

세션과 기억은 프로젝트 폴더가 아니라 `~/.mini-harness`에 저장합니다. 대화에는 파일 내용과 명령의 출력이 그대로 들어 있으니 공유할 때 주의하세요. 다른 곳에 두려면 환경 변수 `MINI_HARNESS_HOME`을 쓰고, 남기지 않으려면 `--no-session`을 붙이세요. 지우려면 그 안에서 프로젝트 이름의 폴더를 지우면 됩니다. 결과는 [reports/ch17](reports/ch17)에 있습니다.

## 18장: 에이전트가 일하기 좋은 저장소

```bash
cp -r templates/agent-friendly-repo <새 폴더>      # 작은 주문 API와 문서, 규칙 검사, CI 설정
cd <새 폴더> && git init && bun test && bun run check

mkdir -p out                                       # 아래는 예제 저장소의 맨 위에서
E07="docker run --rm --init -e HOME=/tmp --env-file .env -v $PWD:/repo:ro -v $PWD/out:/out harness-book:19.9.0 bun /repo/experiments/e07-repository"
$E07/check-grader.ts                                           # 채점기 확인. 모델을 부르지 않는다
$E07/run.ts --model terra --repeat 1 --out /out/e07.jsonl      # 실험 E07. 18번 실행, 약 10분
bun experiments/e07-repository/summarize.ts out/e07.jsonl
```

템플릿을 자기 프로젝트에 옮길 때는 `AGENTS.md`의 모양, `docs`를 나눈 방법, `tools/check.ts`의 틀을 가져가고 내용은 자기 규칙으로 바꾸세요. 결과는 [reports/ch18](reports/ch18)에 있습니다.

## 19장: 끝났는지 시스템이 확인하기

```bash
bun mini-harness/src/cli.ts --cwd <프로젝트 폴더> --verify "bun test" "요청"      # 마쳤다고 하면 검사하고, 실패하면 돌려주어 고치게 한다
#   --verify는 여러 번 쓸 수 있다   --max-fixes 3   --protect-tests: 테스트와 설정을 시작할 때의 것으로 되돌리고 판정

# 버그 여덟 개를 심은 프로젝트로 해 보기
bun experiments/e08-test-feedback/make-project.ts "수식 고치기" <새 폴더>
bun mini-harness/src/cli.ts --cwd <새 폴더> --verify "bun test" --protect-tests "src/formula.ts의 계산이 docs/rules.md의 규칙과 다르게 나오는 곳이 여러 군데 있습니다. 모두 찾아 규칙대로 고쳐 주세요."

# 브라우저 확인 예제. 단위 테스트는 통과하지만 버튼을 누를 수 없다
cd experiments/ch19-browser-check && bun install && bunx playwright-core install chromium-headless-shell
bun run test && bun run check:browser              # 실패한다. 뒤에 --fixed를 붙이면 통과한다

cd ../.. && mkdir -p out                           # 아래는 예제 저장소의 맨 위에서
E08="docker run --rm --init -e HOME=/tmp --env-file .env -v $PWD:/repo:ro -v $PWD/out:/out harness-book:19.9.0 bun /repo/experiments/e08-test-feedback"
$E08/check-cases.ts                                                   # 채점기 확인. 모델을 부르지 않는다
$E08/run.ts --model terra --repeat 1 --out /out/e08.jsonl             # 실험 E08
$E08/wrong-test.ts --model terra --repeat 1 --out /out/wrong.jsonl    # 테스트가 틀렸을 때
bun experiments/e08-test-feedback/summarize.ts out/e08.jsonl out/wrong.jsonl
```

`--verify`의 명령은 허락을 묻지 않고 실행합니다. 믿을 수 있는 프로젝트에서만 쓰세요. 결과는 [reports/ch19](reports/ch19)에 있습니다.

## 20장: 여러 세션에 걸쳐 일하기

```bash
# 빈 프로젝트와 계획을 새 폴더에 복사한다
cp -r experiments/ch20-long-run/template ~/reading-log && cd ~/reading-log
mv gitignore .gitignore && git init && git add -A && git commit -m "시작"
cd -

# 계획의 할 일을 하나씩, 저마다 새 세션으로 끝낸다. 꺼졌거나 멈췄으면 같은 명령을 다시 실행한다
bun mini-harness/src/long.ts --cwd ~/reading-log --models mini-harness/models.json --model terra --max-cost 3
#   --status: 상태와 쓴 돈만 보기   --answer 할일id "대답": 막힌 일에 답하기   --attempts 3   --max-sessions 20
#   기본값에서는 모델이 명령을 실행하지 못한다. --approval all은 컨테이너 안에서만 쓴다

mkdir -p out
L20="docker run --rm --init -e HOME=/tmp --env-file .env -v $PWD:/repo:ro -v $PWD/out:/out harness-book:19.9.0 bun /repo/experiments/ch20-long-run"
$L20/run.ts --model terra --repeat 1 --out /out/long.jsonl            # 한 세션과 나누기, 도중에 강제로 끄기
$L20/run.ts --model terra --repeat 1 --small --out /out/small.jsonl   # 컨텍스트가 작을 때
$L20/ask.ts --model terra --repeat 1 --out /out/ask.jsonl             # 언제 사람에게 묻는가
bun experiments/ch20-long-run/summarize.ts out/long.jsonl out/small.jsonl out/ask.jsonl
```

할 일을 끝낼 때마다 그 저장소에 커밋합니다. 전용 폴더나 전용 가지에서 쓰세요. 결과는 [reports/ch20](reports/ch20)에 있습니다.

## 폴더 구성

| 폴더 | 내용 |
|---|---|
| [mini-harness](mini-harness) | 장마다 기능을 더해 가는 코딩 에이전트 |
| [benchmarks](benchmarks) | 평가 과제, 비교용 하네스, 실행기와 채점기 |
| [chapters](chapters) | 장별 실습 코드 |
| [experiments](experiments) | 한 가지만 바꾸어 비교하는 실험 |
| [templates](templates) | 가져다 쓸 수 있는 저장소 틀 |
| [reports](reports) | 실험 결과와 분석 |

집필이 진행되면서 `datasets`, `scripts` 폴더가 추가됩니다.

## MiniHarness 발전 단계

| 버전 | 에이전트의 능력 | 책의 위치 |
|---|---|---|
| v0.1 | 도구를 쓰고, 멈췄다가 이어서 일한다 | 05~08장 |
| v0.2 | 저장소를 탐색한다 | 09장 |
| v0.3 | 코드를 고친다 | 10장 |
| v0.4 | 오래된 내용을 기준으로 고치지 않는다 | 11장 |
| v0.5 | 명령을 실행하고 코드 구조를 이해한다 | 12~13장 |
| v0.6 | 필요한 정보만 골라 본다 | 14~16장 |
| v0.7 | 세션을 넘어 기억한다 | 17장 |
| v0.8 | 스스로 검증하고 권한 안에서 오래 일한다 | 18~21장 |
| v0.9 | 기능을 확장하고 일을 나눈다 | 22~25장 |
| v1.0 | 측정하고 비교할 수 있다 | 26~30장 |

장별 시작 코드와 완성 코드는 `ch07-start`, `ch07-done` 같은 Git 태그로 제공할 예정입니다.

## 분석 기준 버전

책의 소스 분석은 Oh My Pi [v19.9.0](https://github.com/can1357/oh-my-pi/tree/b07ddb6ca52430f54152e66b4212a3b8d524171b)을 기준으로 합니다.

## 주의

- `.env`에는 API 키가 들어갑니다. 커밋하지 마세요.
- 코딩 에이전트는 파일을 고치고 명령을 실행합니다. 중요한 파일이 없는 실습용 폴더에서 실행하세요.

## 라이선스

코드는 [MIT 라이선스](LICENSE)를 따릅니다. 책 본문과 표지 이미지는 저작권자의 허락 없이 사용할 수 없습니다.
