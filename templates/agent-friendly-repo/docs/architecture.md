# 구조

요청은 한 방향으로만 흐른다.

```text
routes → services → data
   └────────┴───────┴──→ shared
```

| 폴더 | 하는 일 | 하지 않는 일 |
|---|---|---|
| `src/routes` | 주소를 정하고, 입력을 꺼내고, 내보낼 모양으로 바꾼다 | data를 직접 부르지 않는다. 업무 규칙을 넣지 않는다 |
| `src/services` | 업무 규칙. 다른 service를 불러도 된다 | routes를 부르지 않는다. 응답의 모양을 모른다 |
| `src/data` | 표 하나에 파일 하나. 넣고 꺼낸다 | 규칙을 넣지 않는다 |
| `src/shared` | 어디서나 쓰는 작은 함수 | 다른 폴더를 부르지 않는다 |

`import type`으로 타입만 가져오는 것은 괜찮다.

새 주소를 만들 때는 `src/routes`의 배열에 더하고, 새 파일이라면 `src/app.ts`의 routes에도 넣는다.

까닭: [0001 한 방향 구조](decisions/0001-one-way-layers.md)
