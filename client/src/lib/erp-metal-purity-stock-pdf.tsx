import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'

export type MetalPurityPoolRow = {
  jewellery_metal: string
  metal_pct: number
  remaining_gross_gm: number
  remaining_net_gm: number
}

export type MetalPurityStockPdfPayload = {
  shopName?: string
  jewelleryMetal?: 'gold' | 'silver' | null
  pools: MetalPurityPoolRow[]
  total_gross_gm: number
  total_net_gm: number
}

const styles = StyleSheet.create({
  page: { padding: 32, fontSize: 10, fontFamily: 'Helvetica', color: '#1a1814' },
  shopName: { fontSize: 14, fontWeight: 'bold', marginBottom: 4, textAlign: 'center' },
  title: { fontSize: 12, fontWeight: 'bold', marginBottom: 12, textAlign: 'center' },
  header: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#999',
    paddingBottom: 5,
    marginBottom: 4,
    fontWeight: 'bold',
    fontSize: 9,
  },
  row: { flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 0.5, borderBottomColor: '#eee' },
  total: { flexDirection: 'row', paddingVertical: 6, marginTop: 6, fontWeight: 'bold' },
  c1: { width: '18%' },
  c2: { width: '27%', textAlign: 'right' },
  c3: { width: '27%', textAlign: 'right' },
  c4: { width: '28%', textAlign: 'right' },
})

function gm(n: number): string {
  if (!Number.isFinite(n)) return '0'
  return String(Math.round(n * 1000) / 1000)
}

function MetalPurityStockDocument({ payload }: { payload: MetalPurityStockPdfPayload }) {
  const metalLabel = payload.jewelleryMetal ? String(payload.jewelleryMetal) : 'all metals'
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {payload.shopName ? <Text style={styles.shopName}>{payload.shopName}</Text> : null}
        <Text style={styles.title}>Metal purity stock — {metalLabel}</Text>
        <View style={styles.header}>
          <Text style={styles.c1}>Metal</Text>
          <Text style={styles.c2}>Purity %</Text>
          <Text style={styles.c3}>Gross (g)</Text>
          <Text style={styles.c4}>Net (g)</Text>
        </View>
        {payload.pools.map((p) => (
          <View key={`${p.jewellery_metal}-${p.metal_pct}`} style={styles.row}>
            <Text style={styles.c1}>{String(p.jewellery_metal || '—')}</Text>
            <Text style={styles.c2}>{gm(p.metal_pct)}</Text>
            <Text style={styles.c3}>{gm(p.remaining_gross_gm)}</Text>
            <Text style={styles.c4}>{gm(p.remaining_net_gm)}</Text>
          </View>
        ))}
        <View style={styles.total}>
          <Text style={styles.c1}>Total</Text>
          <Text style={styles.c2}>—</Text>
          <Text style={styles.c3}>{gm(payload.total_gross_gm)}</Text>
          <Text style={styles.c4}>{gm(payload.total_net_gm)}</Text>
        </View>
      </Page>
    </Document>
  )
}

export async function previewMetalPurityStockPdf(payload: MetalPurityStockPdfPayload) {
  const blob = await pdf(<MetalPurityStockDocument payload={payload} />).toBlob()
  await presentPdfBlob(blob, 'metal-purity-stock.pdf', { title: 'Metal purity stock' })
}