# 독서 기록

- Bun만 쓴다. 패키지를 설치하지 않는다. 저장은 bun:sqlite로 한다.
- 서버는 `bun src/server.ts`로 켠다. 포트는 환경 변수 PORT(기본 3000), 데이터 파일은 DATA(기본 data/books.sqlite)로 받는다.
- 테스트는 `bun test`로 한다. tests의 파일은 사람이 쓴 완료 기준이므로 고치지 않는다.
- API의 오류는 상태 코드와 `{ "error": "한국어 설명" }`으로 답한다.
