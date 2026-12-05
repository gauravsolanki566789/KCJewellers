import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatPdfInr } from '@/lib/erp-ledger-labels'
import { sanitizePdfText } from '@/lib/pdf-text-utils'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

const BORDER = '#1a1814'

const styles = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingHorizontal: 20,
    paddingBottom: 40,
    fontSize: 7,
    fontFamily: 'Helvetica',
    color: '#1a1814',
  },
  shopName: { fontSize: 13, fontWeight: 'bold', textAlign: 'center', marginBottom: 4 },
  title: { fontSize: 10, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
  sub: { fontSize: 8, color: '#444', textAlign: 'center', marginBottom: 10 },
  section: { fontSize: 9, fontWeight: 'bold', marginTop: 8, marginBottom: 4 },
  kpiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 6 },
  kpi: { borderWidth: 0.75, borderColor: BORDER, padding: 4, minWidth: '30%' },
  kpiLabel: { fontSize: 6.5, color: '#555' },
  kpiVal: { fontSize: 8, fontWeight: 'bold', marginTop: 2 },
  tableOuter: { borderWidth: 1, borderColor: BORDER, width: '100%', marginTop: 4 },
  row: { flexDirection: 'row', width: '100%' },
  head: { backgroundColor: '#f7f4ef' },
  cell: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    padding: 2,
    fontSize: 5.8,
  },
  right: { textAlign: 'right' },
  last: { borderRightWidth: 0 },
  cDoc: { width: 44, flexShrink: 0 },
  cDate: { width: 44, flexShrink: 0 },
  cParty: { flex: 1, minWidth: 60 },
  cNum: { width: 44, flexShrink: 0 },
})

type FilingPayload = {
  shopName?: string
  periodLabel: string
  report: {
    sales: { bills: Array<Record<string, unknown>>; gst_totals?: Record<string, number> }
    purchases: { purchases: Array<Record<string, unknown>>; gst_totals?: Record<string, number> }
    net_gst: Record<string, number>
  }
}

function numCell(v: unknown) {
  return formatPdfInr(Number(v) || 0)
}

function SalesRows({ bills }: { bills: Array<Record<string, unknown>> }) {
  return (
    <>
      <View style={[styles.row, styles.head]}>
        <Text style={[styles.cell, styles.cDoc]}>Bill</Text>
        <Text style={[styles.cell, styles.cDate]}>Date</Text>
        <Text style={[styles.cell, styles.cParty]}>Customer</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>Taxable</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>CGST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>SGST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>IGST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>GST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right, styles.last]}>Net</Text>
      </View>
      {bills.map((b, i) => (
        <View key={i} style={styles.row} wrap={false}>
          <Text style={[styles.cell, styles.cDoc]}>{sanitizePdfText(String(b.bill_number))}</Text>
          <Text style={[styles.cell, styles.cDate]}>{formatErpDateDdMmYyyy(String(b.bill_date))}</Text>
          <Text style={[styles.cell, styles.cParty]}>{sanitizePdfText(String(b.customer_name || ''))}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(b.taxable_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(b.cgst_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(b.sgst_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(b.igst_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(b.gst_total_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right, styles.last]}>{numCell(b.total_inr)}</Text>
        </View>
      ))}
    </>
  )
}

function PurchaseRows({ rows }: { rows: Array<Record<string, unknown>> }) {
  return (
    <>
      <View style={[styles.row, styles.head]}>
        <Text style={[styles.cell, styles.cDoc]}>Doc</Text>
        <Text style={[styles.cell, styles.cDate]}>Date</Text>
        <Text style={[styles.cell, styles.cParty]}>Party</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>Taxable</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>CGST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>SGST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>IGST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right]}>GST</Text>
        <Text style={[styles.cell, styles.cNum, styles.right, styles.last]}>Net</Text>
      </View>
      {rows.map((p, i) => (
        <View key={i} style={styles.row} wrap={false}>
          <Text style={[styles.cell, styles.cDoc]}>{sanitizePdfText(String(p.doc_number))}</Text>
          <Text style={[styles.cell, styles.cDate]}>{formatErpDateDdMmYyyy(String(p.doc_date))}</Text>
          <Text style={[styles.cell, styles.cParty]}>{sanitizePdfText(String(p.party_name || ''))}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(p.taxable_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(p.cgst_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(p.sgst_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(p.igst_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right]}>{numCell(p.gst_total_inr)}</Text>
          <Text style={[styles.cell, styles.cNum, styles.right, styles.last]}>{numCell(p.total_inr)}</Text>
        </View>
      ))}
    </>
  )
}

function FilingDocument({ payload }: { payload: FilingPayload }) {
  const n = payload.report.net_gst
  const shop = payload.shopName?.trim() || 'GST filing summary'
  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page} wrap>
        <Text style={styles.shopName}>{sanitizePdfText(shop)}</Text>
        <Text style={styles.title}>GST filing summary — sales + purchases</Text>
        <Text style={styles.sub}>{sanitizePdfText(payload.periodLabel)}</Text>
        <View style={styles.kpiRow}>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Output GST (sales)</Text>
            <Text style={styles.kpiVal}>{numCell(n.output_gst_total_inr)}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Input GST (purchases)</Text>
            <Text style={styles.kpiVal}>{numCell(n.input_gst_total_inr)}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Net GST payable</Text>
            <Text style={styles.kpiVal}>{numCell(n.net_gst_payable_inr)}</Text>
          </View>
        </View>
        <Text style={styles.section}>Output tax — GST sales</Text>
        <View style={styles.tableOuter}>
          <SalesRows bills={payload.report.sales.bills} />
        </View>
        <Text style={styles.section}>Input tax — PV &amp; purchases</Text>
        <View style={styles.tableOuter}>
          <PurchaseRows rows={payload.report.purchases.purchases} />
        </View>
        <View style={[styles.kpiRow, { marginTop: 10 }]}>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Net CGST</Text>
            <Text style={styles.kpiVal}>{numCell(n.net_cgst_inr)}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Net SGST</Text>
            <Text style={styles.kpiVal}>{numCell(n.net_sgst_inr)}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Net IGST</Text>
            <Text style={styles.kpiVal}>{numCell(n.net_igst_inr)}</Text>
          </View>
        </View>
      </Page>
    </Document>
  )
}

export async function previewGstFilingSummaryPdf(payload: FilingPayload): Promise<void> {
  const blob = await pdf(<FilingDocument payload={payload} />).toBlob()
  const fname = `gst-filing-summary-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: 'GST filing summary',
    text: payload.periodLabel,
  })
}