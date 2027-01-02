/** 010-1234-5678 → 010-****-5678 */
export const maskPhone = (phone: string): string => phone.replace(/^(\d{2,3})-?\d{3,4}-?(\d{4})$/, "$1-****-$2");

/** 도로명까지만 남긴다. 서울시 중구 세종대로 110 3층 → 서울시 중구 세종대로 */
export const maskAddress = (address: string): string => address.split(" ").slice(0, 3).join(" ");
