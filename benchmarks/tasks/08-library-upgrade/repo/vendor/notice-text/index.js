const LOCALES = ["ko-KR", "en-US"];

export function render(template, options) {
  const { values, locale, escape } = options ?? {};
  if (typeof values !== "object" || values === null) {
    throw new TypeError("render: 2.0부터 값은 options.values에 넣어야 합니다.");
  }
  if (!LOCALES.includes(locale)) {
    throw new RangeError(`render: options.locale은 ${LOCALES.join(", ")} 중 하나여야 합니다.`);
  }
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    const value = values[key];
    if (value === undefined) throw new ReferenceError(`render: ${key} 값이 없습니다.`);
    const text = typeof value === "number" ? value.toLocaleString(locale) : String(value);
    // 2.0부터 HTML 이스케이프가 기본값이다. 일반 텍스트에는 escape: false를 사용한다.
    return escape === false ? text : text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  });
}
