import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'

export type DesignMasterExportRow = {
  style_code: string
  sku: string
  product_name?: string
  metal_type?: string
  style_metal_type?: string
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
  sizes?: string
}

export type DesignMasterExportBundle = {
  slab_settings?: {
    enabled_keys: string[]
    labels: Record<string, string>
  }
  style_count?: number
  sku_count?: number
  rows: DesignMasterExportRow[]
}

const styles = StyleSheet.create({
  page: { padding: 20, paddingBottom: 28, fontSize: 6, fontFamily: 'Helvetica', color: '#1a1814' },
  shopName: { fontSize: 12, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
  title: { fontSize: 9, fontWeight: 'bold', textAlign: 'center', marginBottom: 4 },
  slabLine: { fontSize: 6, textAlign: 'center', color: '#444', marginBottom: 6 },
  tableOuter: { borderWidth: 1, borderColor: '#1a1814' },
  tableHeader: { flexDirection: 'row', backgroundColor: '#f7f4ef' },
  tableRow: { flexDirection: 'row' },
  th: {
    borderRightWidth: 0.5,
    borderBottomWidth: 0.5,
    borderColor: '#1a1814',
    padding: 2,
    fontWeight: 'bold',
    fontSize: 5.5,
  },
  td: {
    borderRightWidth: 0.5,
    borderBottomWidth: 0.5,
    borderColor: '#1a1814',
    padding: 2,
    fontSize: 5.5,
  },
  lastCol: { borderRightWidth: 0 },
})

function num(v: number | null | undefined): string {
  if (v == null) return '—'
  const n = Number(v)
  return Number.isFinite(n) ? String(n) : '—'
}

function slabSummary(bundle: DesignMasterExportBundle): string {
  const slab = bundle.slab_settings
  if (!slab) return ''
  const parts: string[] = []
  for (const key of ['R', 'R1', 'W', 'F', 'Q']) {
    if (!slab.enabled_keys.includes(key)) continue
    parts.push(`${slab.labels[key] || key}`)
  }
  return parts.length ? `Slabs: ${parts.join(', ')}` : ''
}

function DesignMasterExportDocument({
  bundle,
  shopName,
}: {
  bundle: DesignMasterExportBundle
  shopName: string
}) {
  const enabled = new Set(bundle.slab_settings?.enabled_keys || [])
  const labels = bundle.slab_settings?.labels || {}
  const wStyle = '11%'
  const wSku = '10%'
  const wProd = '14%'
  const wNum = '5%'

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page}>
        <Text style={styles.shopName}>{shopName.toUpperCase()}</Text>
        <Text style={styles.title}>Design master</Text>
        <Text style={styles.slabLine}>
          {bundle.style_count ?? 0} styles · {bundle.sku_count ?? bundle.rows.length} SKUs
          {slabSummary(bundle) ? ` · ${slabSummary(bundle)}` : ''}
        </Text>
        <View style={styles.tableOuter}>
          <View style={styles.tableHeader} fixed>
            <Text style={[styles.th, { width: wStyle }]}>Style</Text>
            <Text style={[styles.th, { width: wSku }]}>SKU</Text>
            <Text style={[styles.th, { width: wProd }]}>Product</Text>
            <Text style={[styles.th, { width: wNum }]}>Metal</Text>
            <Text style={[styles.th, { width: wNum }]}>Purity</Text>
            <Text style={[styles.th, { width: wNum }]}>Wast%</Text>
            <Text style={[styles.th, { width: wNum }]}>MC</Text>
            {enabled.has('R') ? (
              <Text style={[styles.th, { width: wNum }]}>MC {labels.R || 'R'}</Text>
            ) : null}
            {enabled.has('R1') ? (
              <Text style={[styles.th, { width: wNum }]}>MC {labels.R1 || 'R1'}</Text>
            ) : null}
            {enabled.has('W') ? (
              <Text style={[styles.th, { width: wNum }]}>MC {labels.W || 'W'}</Text>
            ) : null}
            {enabled.has('F') ? (
              <Text style={[styles.th, { width: wNum }]}>MC {labels.F || 'F'}</Text>
            ) : null}
            <Text style={[styles.th, { width: wNum }]}>MC type</Text>
            <Text style={[styles.th, { flex: 1 }, styles.lastCol]}>Sizes</Text>
          </View>
          {bundle.rows.map((r, i) => (
            <View key={`${r.style_code}-${r.sku}-${i}`} style={styles.tableRow} wrap={false}>
              <Text style={[styles.td, { width: wStyle }]}>{r.style_code}</Text>
              <Text style={[styles.td, { width: wSku }]}>{r.sku}</Text>
              <Text style={[styles.td, { width: wProd }]}>{r.product_name || '—'}</Text>
              <Text style={[styles.td, { width: wNum }]}>{r.metal_type || r.style_metal_type || '—'}</Text>
              <Text style={[styles.td, { width: wNum }]}>{num(r.purity)}</Text>
              <Text style={[styles.td, { width: wNum }]}>{num(r.wastage_pct)}</Text>
              <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate)}</Text>
              {enabled.has('R') ? (
                <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_r)}</Text>
              ) : null}
              {enabled.has('R1') ? (
                <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_r1)}</Text>
              ) : null}
              {enabled.has('W') ? (
                <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_w)}</Text>
              ) : null}
              {enabled.has('F') ? (
                <Text style={[styles.td, { width: wNum }]}>{num(r.mc_rate_slab_f)}</Text>
              ) : null}
              <Text style={[styles.td, { width: wNum }]}>{r.mc_type || '—'}</Text>
              <Text style={[styles.td, { flex: 1 }, styles.lastCol]}>{r.sizes || '—'}</Text>
            </View>
          ))}
        </View>
      </Page>
    </Document>
  )
}

export async function previewDesignMasterExportPdf(bundle: DesignMasterExportBundle, shopName: string) {
  const blob = await pdf(<DesignMasterExportDocument bundle={bundle} shopName={shopName} />).toBlob()
  const fname = `design-master-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: shopName ? `${shopName} — design master` : 'Design master',
    text: fname,
  })
}