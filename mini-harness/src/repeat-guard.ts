import type { ToolCall } from "./provider.ts";

const MAX_PERIOD = 3;

/** 같은 도구 요청이 되풀이되는지 본다. A A A뿐 아니라 A B A B처럼 번갈아 되풀이되는 것도 찾는다. */
export class RepeatGuard {
  #history: string[] = [];

  record(calls: ToolCall[]) {
    this.#history.push(JSON.stringify(calls.map((call) => [call.name, call.arguments])));
  }

  /** 가장 최근의 묶음이 몇 번 연달아 나왔는지 센다. */
  count(): number {
    let most = 1;
    for (let period = 1; period <= MAX_PERIOD; period++) {
      const recent = this.#history.slice(-period).join();
      let times = 0;
      for (let end = this.#history.length; end >= period; end -= period) {
        if (this.#history.slice(end - period, end).join() !== recent) break;
        times++;
      }
      most = Math.max(most, times);
    }
    return most;
  }
}
