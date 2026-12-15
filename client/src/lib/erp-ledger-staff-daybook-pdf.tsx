import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

export type StaffDaybookPdfRow = {
  date: string
  staff: string
  source: string
  entry_type: string
  ref: string
  metal: string
  amount_inr: number
  metal_gm: number
  cash_balance_inr: number
  gold_balance_gm: number
  silver_balance_gm: number
  narration: string
}

export type StaffDaybookPdfReport = {
  shopName?: string
  staff: string
  periodLabel: string
  opening: { cash_inr: number; gold_gm: number; silver_gm: number }
  closing: { cash_inr: number; gold_gm: number; silver_gm: number }
  rows: StaffDaybookPdfRow[]
}

const styles = StyleSheet.create({
  page: { padding: 28, fontSize: 8, fontFamily: 'Helvetica' },
  shopName: { fontSize: 13, fontWeight: 'bold', textAlign: 'center', marginBottom: 4, color: '#1a1814' },
  title: { fontSize: 10, fontWeight: 'bold', textAlign: 'center', marginBottom: 2, color: '#1a1814' },
  sub: { fontSize: 8, color: '#444', textAlign: 'center', marginBottom: 10 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  summaryBox: { borderWidth: 0.5, borderColor: '#ccc', padding: 6, minWidth: 100 },
  header: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#999',
    paddingBottom: 3,
    marginBottom: 2,
    fontWeight: 'bold',
  },
  row: { flexDirection: 'row', paddingVertical: 3, borderBottomWidth: 0.5, borderBottomColor: '#eee' },
  c1: { width: '9%' },
  c2: { width: '8%' },
  c3: { width: '12%' },
  c4: { width: '8%' },
  c5: { width: '6%' },
  c6: { width: '7%', textAlign: 'right' },
  c7: { width: '7%', textAlign: 'right' },
  c8: { width: '9%', textAlign: 'right' },
  c9: { width: '8%', textAlign: 'right' },
  c10: { width: '8%', textAlign: 'right' },
  c11: { width: '18%', fontSize: 7 },
})

function StaffDaybookDocument({ report }: { report: StaffDaybookPdfReport }) {
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {report.shopName ? <Text style={styles.shopName}>{report.shopName}</Text> : null}
        <Text style={styles.title}>Staff daybook</Text>
        <Text style={styles.sub}>
          {report.staff} · {report.periodLabel}
        </Text>
        <View style={styles.summary}>
          <View style={styles.summaryBox}>
            <Text>Opening cash ₹{report.opening.cash_inr.toFixed(2)}</Text>
            <Text>Closing cash ₹{report.closing.cash_inr.toFixed(2)}</Text>
          </View>
          <View style={styles.summaryBox}>
            <Text>Opening gold {report.opening.gold_gm.toFixed(3)} g</Text>
            <Text>Closing gold {report.closing.gold_gm.toFixed(3)} g</Text>
          </View>
          <View style={styles.summaryBox}>
            <Text>Opening silver {report.opening.silver_gm.toFixed(3)} g</Text>
            <Text>Closing silver {report.closing.silver_gm.toFixed(3)} g</Text>
          </View>
        </View>
        <View style={styles.header} fixed>
          <Text style={styles.c1}>Date</Text>
          <Text style={styles.c2}>Staff</Text>
          <Text style={styles.c3}>Type</Text>
          <Text style={styles.c4}>Ref</Text>
          <Text style={styles.c5}>Metal</Text>
          <Text style={styles.c6}>₹</Text>
          <Text style={styles.c7}>g</Text>
          <Text style={styles.c8}>Cash bal</Text>
          <Text style={styles.c9}>Gold bal</Text>
          <Text style={styles.c10}>Silver bal</Text>
          <Text style={styles.c11}>Details</Text>
        </View>
        {report.rows.map((r, i) => (
          <View key={i} style={styles.row}>
            <Text style={styles.c1}>{formatErpDateDdMmYyyy(String(r.date).slice(0, 10))}</Text>
            <Text style={styles.c2}>{r.staff || '—'}</Text>
            <Text style={styles.c3}>{r.source} · {r.entry_type}</Text>
            <Text style={styles.c4}>{r.ref || '—'}</Text>
            <Text style={styles.c5}>{r.metal || '—'}</Text>
            <Text style={styles.c6}>{r.amount_inr.toFixed(2)}</Text>
            <Text style={styles.c7}>{r.metal_gm.toFixed(3)}</Text>
            <Text style={styles.c8}>{r.cash_balance_inr.toFixed(2)}</Text>
            <Text style={styles.c9}>{r.gold_balance_gm.toFixed(3)}</Text>
            <Text style={styles.c10}>{r.silver_balance_gm.toFixed(3)}</Text>
            <Text style={styles.c11}>{r.narration}</Text>
          </View>
        ))}
      </Page>
    </Document>
  )
}

export async function previewStaffDaybookPdf(report: StaffDaybookPdfReport): Promise<void> {
  const blob = await pdf(<StaffDaybookDocument report={report} />).toBlob()
  const fname = `staff-daybook-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: 'Staff daybook',
    text: report.periodLabel,
  })
}