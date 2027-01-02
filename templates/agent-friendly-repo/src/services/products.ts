import { type Product, products } from "../data/products.ts";
import { AppError } from "../shared/errors.ts";

export const listProducts = (): Product[] => products.where(({ stock }) => stock > 0);

export function takeStock(id: string, count: number): Product {
  const product = products.find(id);
  if (!product) throw new AppError("PRODUCT_NOT_FOUND");
  if (product.stock < count) throw new AppError("OUT_OF_STOCK");
  product.stock -= count;
  products.save(product);
  return product;
}
