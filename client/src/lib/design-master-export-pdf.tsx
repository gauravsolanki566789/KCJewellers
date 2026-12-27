import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'

export type DesignMasterExportRow = {
  style_code: string
  sku: string
  product_name?: string
  size?: string
  metal_type?: string
  purity?: number | null
  wastage_pct?: number | null
  mc_rate?: number | null
  mc_rate_slab_r?: number | null
  mc_rate_slab_r1?: number | null
  mc_rate_slab_w?: number | null
  mc_rate_slab_f?: number | null
  metal_slab_r_pct?: number | null
  metal_slab_r1_pct?: number | null
  metal_slab_w_pct?: number | null
  metal_slab_f_pct?: number | null
  mc_type?: string
}

export type DesignMasterExportBundle = {
  slab_settings?: {
    enabled_keys: string[]
    labels: Record<string, string>
  }
  metal_filter?: string
  rows: DesignMasterExportRow[]
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 24, fontSize: 5.5, fontFamily: 'Helvetica', color: '#1a1814' },
  shopName: { fontSize: 11, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
  title: { fontSize: 8, fontWeight: 'bold', textAlign: 'center', marginBottom: 6, color: '#1a1814' },
  tableOuter: { borderWidth: 1, borderColor: '#1a1814' },
  tableHeader: { flexDirection: 'row', backgroundColor: '#f7f4ef' },
  tableRow: { flexDirection: 'row' },
  th: {
    borderRightWidth: 0.5,
    borderBottomWidth: 0.5,
    borderColor: '#1a1814',
    padding: 2,
    fontWeight: 'bold',
    fontSize: 5,
    color: '#1a1814',
  },
  td: {
    borderRightWidth: 0.5,
    borderBottomWidth: 0.5,
    borderColor: '#1a1814',
    padding: 2,
    fontSize: 5,
    color: '#1a1814',
  },
  lastCol: { borderRightWidth: 0 },
})

function num(v: number | null | undefined): string {
  if (v == null) return ''
  const n = Number(v)
  return Number.isFinite(n) ? String(n) : ''
}

function DesignMasterExportDocument({
  bundle,
  shopName,
}: {
  bundle: DesignMasterExportBundle
  shopName: string
}) {
  const enabled = new Set(bundle.slab_settings?.enabled_keys || ['R', 'R1', 'W', 'F'])
  const metalLabel =
    bundle.metal_filter && bundle.metal_filter !== 'all'
      ? ` — ${bundle.metal_filter}`
      : ''
  const wStyle = '10%'
  const wSku = '8%'
  const wProd = '12%'
  const wSize = '5%'
  const wNum = '4.5%'

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page}>
        <Text style={styles.shopName}>{shopName.toUpperCase()}</Text>
        <Text style={styles.title}>Design master{metalLabel}</Text>
        <View style={styles.tableOuter}>
          <View style={styles.tableHeader} fixed>
            <Text style={[styles.th, { width: wStyle }]}>Style</Text>
            <Text style={[styles.th, { width: wSku }]}>SKU</Text>
            <Text style={[styles.th, { width: wProd }]}>Product</Text>
            <Text style={[styles.th, { width: wSize }]}>Size</Text>
            <Text style={[styles.th, { width: wNum }]}>Metal</Text>
            <Text style={[styles.th, { width: wNum }]}>Purity</Text>
            <Text style={[styles.th, { width: wNum }]}>Wast%</Text>
            <Text style={[styles.th, { width: wNum }]}>MC</Text>
            {enabled.has('R') ? <Text style={[styles.th, { width: wNum }]}>MC R</Text> : null}
            {enabled.has('R1') ? <Text style={[styles.th, { width: wNum }]}>MC R1</Text> : null}
            {enabled.has('W') ? <Text style={[styles.th, { width: wNum }]}>MC W</Text> : null}
            {enabled.has('F') ? <Text style={[styles.th, { width: wNum }]}>MC F</Text> : null}
            <Text style={[styles.th, { width: wNum }]}>MC type</Text>
            {enabled.has('R') ? <Text style={[styles.th, { width: wNum }, styles.lastCol]}>MET R%</Text> : null}
          </View>
          {bundle.rows.map((r, i) => (
            <View key={`${r.style_code}-${r.sku}-${r.product_name}-${r.size}-${i}`} style={styles.tableRow} wrap={false}>
              <Text style={[styles.td, { width: wStyle }]}>{r.style_code}</Text>
              <Text style={[styles.td, { width: wSku }]}>{r.sku}</Text>
              <Text style={[styles.td, { width: wProd }]}>{r.product_name || ''}</Text>
              <Text style={[styles.td, { width: wSize }]}>{r.size || ''}</Text>
              <Text style={[styles.td, { width: wNum }]}>{r.metal_type || ''}</Text>
              <Text style={[styles.td, { width: wNum }]}>{num(r.purity)}</Text>
              <Text style={[styles.td, { width: wNum }]}>{num(r.wastage_pct)}</Text>
              <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate)}</Text>
              {enabled.has('R') ? <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_r)}</Text> : null}
              {enabled.has('R1') ? <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_r1)}</Text> : null}
              {enabled.has('W') ? <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_w)}</Text> : null}
              {enabled.has('F') ? <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_f)}</Text> : null}
              <Text style={[styles.td, { width: wNum }]}>{r.mc_type || ''}</Text>
              {enabled.has('R') ? (
                <Text style={[styles.td, { width: wNum }, styles.lastCol]}>{num(r.metal_slab_r_pct)}</Text>
              ) : null}
            </View>
          ))}
        </View>
      </Page>
    </Document>
  )
}

export async function previewDesignMasterExportPdf(bundle: DesignMasterExportBundle, shopName: string) {
  const blob = await pdf(<DesignMasterExportDocument bundle={bundle} shopName={shopName} />).toBlob()
  const metalBit =
    bundle.metal_filter && bundle.metal_filter !== 'all'
      ? `-${String(bundle.metal_filter).toLowerCase()}`
      : ''
  const fname = `design-master${metalBit}-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: shopName ? `${shopName} — design master` : 'Design master',
    text: fname,
  })
}

/** Which jewellery metals have at least one style in the design tree. */
export function designMasterExportMetalTargets(
  tree: { style_code: string; metal_type?: string | null; skus?: { metal_type?: string | null }[] }[],
): ('Gold' | 'Silver')[] {
  const has = { Gold: false, Silver: false }
  for (const st of tree) {
    const mt = String(st.metal_type || '').toLowerCase()
    if (mt.includes('gold')) has.Gold = true
    if (mt.includes('silver')) has.Silver = true
    for (const sk of st.skus || []) {
      const sm = String(sk.metal_type || '').toLowerCase()
      if (sm.includes('gold')) has.Gold = true
      if (sm.includes('silver')) has.Silver = true
    }
  }
  const out: ('Gold' | 'Silver')[] = []
  if (has.Silver) out.push('Silver')
  if (has.Gold) out.push('Gold')
  return out
}