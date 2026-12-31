import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/** 모델이 준 경로가 작업 폴더 밖을 가리키면 거절한다. 심볼릭 링크도 따라가서 확인한다. */
export async function inside(cwd: string, path: string): Promise<string> {
  const root = await realpath(cwd);
  const target = await realTarget(resolve(root, path));
  const fromRoot = relative(root, target);
  if (/^\.\.($|[\\/])/.test(fromRoot) || isAbsolute(fromRoot))
    throw new Error(`작업 폴더 밖의 경로는 쓸 수 없습니다: ${path}. 작업 폴더 기준의 경로를 쓰세요.`);
  return target;
}

/** 아직 없는 파일이면 존재하는 가장 가까운 폴더까지 링크를 따라간다. */
async function realTarget(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) throw error;
    return join(await realTarget(dirname(path)), path.slice(dirname(path).length));
  }
}
