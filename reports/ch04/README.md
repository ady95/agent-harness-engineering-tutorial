# 04장 실행 기록

- 측정일: 2026-12-31 (한국 시간)
- Oh My Pi v19.9.0(`b07ddb6ca52430f54152e66b4212a3b8d524171b`), Pi v1.12.0(`145f6b3a1f9239e82e587ad60a17290227ae1b55`), OpenCode v2.7.0(`0bca64a044e2313bc4120aabb9b7eef995dcee1c`)
- 모델 gpt-6.1-terra, 추론 강도 low, Ubuntu, Bun 1.5.0

## 패키지 의존 관계

`bun chapters/ch04/import-graph.ts <소스 폴더>`의 출력이다. 테스트 파일은 빼고, 한 파일이 같은 패키지를 여러 번 불러와도 한 번으로 센다.

| 패키지 | 파일 | 줄 | 불러오는 패키지(파일 수) |
|---|---:|---:|---|
| coding-agent | 2629 | 888,855 | utils(1294), tui(555), ai(482), wire(325), agent(315), natives(230), catalog(169), omptype(109), snapcompact(26), mnemopi(11), stats(7) |
| ai | 427 | 155,550 | utils(183), catalog(150), omptype(36), wire(10), natives(2) |
| utils | 186 | 58,483 | natives(6), omptype(1) |
| catalog | 113 | 44,226 | utils(24), omptype(8) |
| tui | 172 | 38,849 | wire(65), utils(45), natives(9) |
| stats | 109 | 31,436 | utils(22), ai(6), catalog(4) |
| agent | 39 | 23,829 | ai(31), utils(19), catalog(10), snapcompact(4), wire(1), natives(1) |
| mnemopi | 52 | 15,165 | utils(12), ai(5), natives(2), catalog(1) |
| omptype | 22 | 13,061 | 없음 |
| metaharness | 26 | 10,435 | utils(9), coding-agent(4), catalog(2), ai(1) |
| collab-web | 71 | 8,965 | wire(14), utils(9), stats(4) |
| typescript-edit-benchmark | 10 | 4,331 | natives(3), coding-agent(2), utils(1), agent(1), ai(1) |
| wire | 9 | 3,858 | 없음 |
| snapcompact | 2 | 2,819 | omptype(1), ai(1), catalog(1), natives(1), utils(1), wire(1) |

`crates`의 Rust 파일은 다른 프로젝트에서 가져온 코드를 포함해 1,097,373줄이다.

## Pi와 Oh My Pi의 입력 크기

`chapters/ch03/library`에서 "이 프로젝트에서 연체료가 어디서 어떻게 계산되는지 설명해 주세요. 파일은 고치지 마세요."를 컨테이너 안에서 출력 전용 방식으로 한 번씩 실행했다. 입력은 캐시에서 읽은 토큰을 포함한 값이다.

| 호출 | Pi 입력 | Pi 도구 | Oh My Pi 입력 | Oh My Pi 도구 |
|---:|---:|---|---:|---|
| 1 | 1,118 | bash | 8,443 | grep |
| 2 | 1,215 | bash | 8,755 | read |
| 3 | 1,571 | read | 8,839 | read |
| 4 | 1,628 | read | 8,965 | read |
| 5 | 1,720 | read | 9,116 | read |
| 6 | 1,854 | read | 9,221 | read |
| 7 | 2,013 | read | 9,275 | read |
| 8 | 2,075 | read | 9,395 | (답변) |
| 9 | 2,203 | read | | |
| 10 | 2,317 | (답변) | | |
| 합계 | 17,714 | | 72,009 | |

첫 호출의 크기는 하네스가 정하지만 호출 수는 모델의 선택에 따라 달라진다. Pi의 첫 실행은 API 호출 한도에 걸려 중단되어 다시 실행했다.
