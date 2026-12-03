'use client'
import axios from "axios"
import { useEffect, useState } from "react"
import ProductCard from "./ProductCard"
import { TWO_THREE_GRID_IMAGE_SIZES } from "@/lib/product-card-image-sizes"

export default function ProductsGrid() {
  const [products, setProducts] = useState<any[]>([])
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
    const load = async () => {
      try {
        const res = await axios.get(`${url}/api/products`, { params: { limit: 12 } })
        setProducts(res.data?.items || res.data || [])
      } catch {}
    }
    load()
  }, [])
  return (
    <div className="glass-card p-4">
      <div className="text-lg font-semibold mb-3">Products</div>
      <div className="grid grid-cols-2 items-start sm:grid-cols-3 gap-3">
        {products.map((p: any) => (
          <ProductCard
            key={p.barcode || p.id}
            product={p}
            imageSizes={TWO_THREE_GRID_IMAGE_SIZES}
          />
        ))}
      </div>
    </div>
  )
}
