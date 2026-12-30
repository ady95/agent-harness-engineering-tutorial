# 에이전트 실행과 채점에 함께 쓰는 환경. 버전은 책의 기준 버전으로 고정한다.
FROM oven/bun:1.5.0-debian
RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL -o /usr/local/bin/omp https://github.com/can1357/oh-my-pi/releases/download/v19.9.0/omp-linux-x64 \
  && echo "567e8faef49761125e8ac6e0e6c02b299c2ca38d9d696f151d130da4d577d142  /usr/local/bin/omp" | sha256sum -c - \
  && chmod +x /usr/local/bin/omp
WORKDIR /work
ENTRYPOINT []
