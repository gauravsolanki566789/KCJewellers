import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

export type MetalBalancesPdfRow = {
  name: string
  mobile: string
  gold_balance_gm: number
  silver_balance_gm: number
  total_metal_balance_gm: number
}

export type MetalBalancesPdfReport = {
  shopName?: string
  periodLabel: string
  summary: {
    customer_count: number
    total_gold_balance_gm: number
    total_silver_balance_gm: number
  }
  rows: MetalBalancesPdfRow[]
}

const styles = StyleSheet.create({
  page: { padding: 32, fontSize: 9, fontFamily: 'Helvetica' },
  shopName: { fontSize: 14, fontWeight: 'bold', marginBottom: 4, textAlign: 'center', color: '#1a1814' },
  title: { fontSize: 11, fontWeight: 'bold', marginBottom: 4, textAlign: 'center', color: '#1a1814' },
  sub: { fontSize: 9, color: '#444', marginBottom: 12, textAlign: 'center' },
  summaryRow: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginBottom: 14 },
  summaryBox: { padding: 8, borderWidth: 0.5, borderColor: '#ccc', minWidth: 120 },
  tableHeader: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#999',
    paddingBottom: 4,
    marginBottom: 4,
    fontWeight: 'bold',
  },
  tableRow: { flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: '#eee' },
  cName: { width: '32%' },
  cMobile: { width: '18%' },
  cGold: { width: '16%', textAlign: 'right' },
  cSilver: { width: '16%', textAlign: 'right' },
  cTotal: { width: '18%', textAlign: 'right' },
})

function fmtGm(gm: number): string {
  return `${gm.toFixed(3)} g`
}

function MetalBalancesDocument({ report }: { report: MetalBalancesPdfReport }) {
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {report.shopName ? <Text style={styles.shopName}>{report.shopName}</Text> : null}
        <Text style={styles.title}>Customer metal balances</Text>
        <Text style={styles.sub}>{report.periodLabel}</Text>
        <View style={styles.summaryRow}>
          <View style={styles.summaryBox}>
            <Text>Customers</Text>
            <Text>{report.summary.customer_count}</Text>
          </View>
          <View style={styles.summaryBox}>
            <Text>Total gold</Text>
            <Text>{fmtGm(report.summary.total_gold_balance_gm)}</Text>
          </View>
          <View style={styles.summaryBox}>
            <Text>Total silver</Text>
            <Text>{fmtGm(report.summary.total_silver_balance_gm)}</Text>
          </View>
        </View>
        <View style={styles.tableHeader}>
          <Text style={styles.cName}>Customer</Text>
          <Text style={styles.cMobile}>Mobile</Text>
          <Text style={styles.cGold}>Gold</Text>
          <Text style={styles.cSilver}>Silver</Text>
          <Text style={styles.cTotal}>Total</Text>
        </View>
        {report.rows.map((row, i) => (
          <View key={i} style={styles.tableRow}>
            <Text style={styles.cName}>{row.name}</Text>
            <Text style={styles.cMobile}>{row.mobile || '—'}</Text>
            <Text style={styles.cGold}>{fmtGm(row.gold_balance_gm)}</Text>
            <Text style={styles.cSilver}>{fmtGm(row.silver_balance_gm)}</Text>
            <Text style={styles.cTotal}>{fmtGm(row.total_metal_balance_gm)}</Text>
          </View>
        ))}
      </Page>
    </Document>
  )
}

export function buildMetalBalancesPeriodLabel(from: string, to: string, onDate: string): string {
  const f = from ? formatErpDateDdMmYyyy(from) : '—'
  const t = to ? formatErpDateDdMmYyyy(to) : '—'
  if (onDate) return `On ${formatErpDateDdMmYyyy(onDate)}`
  if (f !== '—' && t !== '—') return `${f} to ${t}`
  return `Generated ${formatErpDateDdMmYyyy(new Date().toISOString().slice(0, 10))}`
}

export async function previewMetalBalancesByTypePdf(report: MetalBalancesPdfReport): Promise<void> {
  const blob = await pdf(<MetalBalancesDocument report={report} />).toBlob()
  const fname = `metal-balances-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: 'Metal balances',
    text: report.periodLabel,
  })
}