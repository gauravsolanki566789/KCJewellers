import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatPdfInr } from '@/lib/erp-ledger-labels'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'
import { sanitizePdfText } from '@/lib/pdf-text-utils'

export type GstSalesRegisterBillRow = {
  bill_number: string
  bill_date: string
  customer_name: string
  item_count: number
  total_inr: number
  status?: string
  gst_enabled?: boolean
  taxable_inr?: number
  cgst_inr?: number
  sgst_inr?: number
  igst_inr?: number
  gst_total_inr?: number
  metal_type?: string
  gold_weight_gm?: number
  silver_weight_gm?: number
  staff_name?: string | null
  created_by_name?: string | null
}

export type GstSalesRegisterGstTotals = {
  taxable_inr: number
  cgst_inr: number
  sgst_inr: number
  igst_inr: number
  gst_total_inr: number
  net_total_inr: number
}

export type GstSalesRegisterPdfReport = {
  shopName?: string
  periodLabel: string
  /** Shown under shop name in PDF */
  reportTitle?: string
  summary: { total: number; totalValue: number; monthCount: number; todayCount: number }
  metal: {
    goldWeightGm: number
    silverWeightGm: number
    goldValueInr: number
    silverValueInr: number
  }
  bills: GstSalesRegisterBillRow[]
  gst_totals?: GstSalesRegisterGstTotals
  /** When true, table includes CGST/SGST/IGST columns (GST sales register). */
  showGstColumns?: boolean
}

const BORDER = '#1a1814'

const styles = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingHorizontal: 20,
    paddingBottom: 48,
    fontSize: 7,
    fontFamily: 'Helvetica',
    color: '#1a1814',
  },
  shopName: { fontSize: 13, fontWeight: 'bold', textAlign: 'center', marginBottom: 4 },
  title: { fontSize: 10, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
  sub: { fontSize: 8, color: '#444', textAlign: 'center', marginBottom: 8 },
  kpiRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 6, gap: 4 },
  kpi: { borderWidth: 0.75, borderColor: BORDER, padding: 4, minWidth: '22%' },
  kpiLabel: { fontSize: 6.5, color: '#555', marginBottom: 2 },
  kpiVal: { fontSize: 8, fontWeight: 'bold' },
  metalTitle: { fontSize: 7.5, fontWeight: 'bold', marginTop: 4, marginBottom: 3, color: '#333' },
  tableOuter: { borderWidth: 1, borderColor: BORDER, marginTop: 8 },
  tableHeader: { flexDirection: 'row', backgroundColor: '#f7f4ef' },
  tableRow: { flexDirection: 'row' },
  th: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    paddingVertical: 3,
    paddingHorizontal: 2,
    fontSize: 6,
    fontWeight: 'bold',
  },
  td: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    paddingVertical: 3,
    paddingHorizontal: 2,
    fontSize: 6,
  },
  tdRight: { textAlign: 'right' },
  lastCol: { borderRightWidth: 0 },
  cellNum: { fontSize: 5.8 },
  footerRow: { backgroundColor: '#f0ebe3' },
  tableRowFull: { flexDirection: 'row', width: '100%', alignItems: 'stretch' },
  cBill: { width: 54, flexShrink: 0 },
  cDate: { width: 50, flexShrink: 0 },
  cCust: { flex: 1, minWidth: 72 },
  cItems: { width: 30, flexShrink: 0 },
  cMetal: { width: 36, flexShrink: 0 },
  cTax: { width: 52, flexShrink: 0 },
  cGst: { width: 46, flexShrink: 0 },
  cNet: { width: 54, flexShrink: 0 },
  footer: {
    position: 'absolute',
    bottom: 18,
    left: 20,
    right: 20,
    textAlign: 'center',
    fontSize: 7,
    color: '#666',
  },
})

function Footer() {
  return (
    <Text style={styles.footer} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} fixed />
  )
}

function hasGoldMetal(metal: GstSalesRegisterPdfReport['metal']) {
  return (metal.goldWeightGm || 0) > 0.0005 || (metal.goldValueInr || 0) > 0.005
}

function fmtInr(n: number | undefined) {
  return formatPdfInr(Number(n) || 0)
}

function GstSalesRegisterDocument({ report }: { report: GstSalesRegisterPdfReport }) {
  const shop = report.shopName?.trim() || 'Sales register'
  const reportTitle = report.reportTitle?.trim() || 'Sales bills register'
  const showGold = hasGoldMetal(report.metal)
  const showGst = report.showGstColumns === true
  const totals = report.gst_totals

  return (
    <Document>
      <Page size="A4" orientation={showGst ? 'landscape' : 'portrait'} style={styles.page} wrap>
        <Text style={styles.shopName}>{sanitizePdfText(shop)}</Text>
        <Text style={styles.title}>{sanitizePdfText(reportTitle)}</Text>
        <Text style={styles.sub}>{sanitizePdfText(report.periodLabel)}</Text>
        <View style={styles.kpiRow}>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Total sales</Text>
            <Text style={styles.kpiVal}>{report.summary.total}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Total value</Text>
            <Text style={styles.kpiVal}>{formatPdfInr(report.summary.totalValue)}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>This month</Text>
            <Text style={styles.kpiVal}>{report.summary.monthCount}</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Today</Text>
            <Text style={styles.kpiVal}>{report.summary.todayCount}</Text>
          </View>
        </View>
        <Text style={styles.metalTitle}>Metal summary — selected period (net weight)</Text>
        <View style={styles.kpiRow}>
          {showGold ? (
            <>
              <View style={styles.kpi}>
                <Text style={styles.kpiLabel}>Gold weight</Text>
                <Text style={styles.kpiVal}>{report.metal.goldWeightGm.toFixed(3)} g</Text>
              </View>
              <View style={styles.kpi}>
                <Text style={styles.kpiLabel}>Gold value</Text>
                <Text style={styles.kpiVal}>{formatPdfInr(report.metal.goldValueInr)}</Text>
              </View>
            </>
          ) : null}
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Silver weight</Text>
            <Text style={styles.kpiVal}>{report.metal.silverWeightGm.toFixed(3)} g</Text>
          </View>
          <View style={styles.kpi}>
            <Text style={styles.kpiLabel}>Silver value</Text>
            <Text style={styles.kpiVal}>{formatPdfInr(report.metal.silverValueInr)}</Text>
          </View>
        </View>
        {showGst && totals ? (
          <View style={styles.kpiRow}>
            <View style={styles.kpi}>
              <Text style={styles.kpiLabel}>CGST total</Text>
              <Text style={styles.kpiVal}>{fmtInr(totals.cgst_inr)}</Text>
            </View>
            <View style={styles.kpi}>
              <Text style={styles.kpiLabel}>SGST total</Text>
              <Text style={styles.kpiVal}>{fmtInr(totals.sgst_inr)}</Text>
            </View>
            <View style={styles.kpi}>
              <Text style={styles.kpiLabel}>IGST total</Text>
              <Text style={styles.kpiVal}>{fmtInr(totals.igst_inr)}</Text>
            </View>
            <View style={styles.kpi}>
              <Text style={styles.kpiLabel}>GST payable</Text>
              <Text style={styles.kpiVal}>{fmtInr(totals.gst_total_inr)}</Text>
            </View>
          </View>
        ) : null}
        <View style={[styles.tableOuter, { width: '100%' }]}>
          <View style={[styles.tableHeader, styles.tableRowFull]}>
            <Text style={[styles.th, styles.cBill]}>Bill no</Text>
            <Text style={[styles.th, styles.cDate]}>Date</Text>
            <Text style={[styles.th, styles.cCust]}>Customer</Text>
            <Text style={[styles.th, styles.cItems, styles.tdRight]}>Items</Text>
            <Text style={[styles.th, styles.cMetal]}>Metal</Text>
            {showGst ? (
              <>
                <Text style={[styles.th, styles.cTax, styles.tdRight]}>Taxable</Text>
                <Text style={[styles.th, styles.cGst, styles.tdRight]}>CGST</Text>
                <Text style={[styles.th, styles.cGst, styles.tdRight]}>SGST</Text>
                <Text style={[styles.th, styles.cGst, styles.tdRight]}>IGST</Text>
                <Text style={[styles.th, styles.cGst, styles.tdRight]}>GST</Text>
              </>
            ) : null}
            <Text
              style={[
                styles.th,
                styles.cNet,
                styles.tdRight,
                styles.lastCol,
              ]}
            >
              Net total
            </Text>
          </View>
          {report.bills.map((b, i) => (
            <View key={`${b.bill_number}-${i}`} style={[styles.tableRow, styles.tableRowFull]} wrap={false}>
              <Text style={[styles.td, styles.cBill]}>{sanitizePdfText(b.bill_number)}</Text>
              <Text style={[styles.td, styles.cDate]}>{formatErpDateDdMmYyyy(b.bill_date)}</Text>
              <Text style={[styles.td, styles.cCust]}>{sanitizePdfText(b.customer_name || '—')}</Text>
              <Text style={[styles.td, styles.cItems, styles.tdRight]}>{String(b.item_count)}</Text>
              <Text style={[styles.td, styles.cMetal]}>{sanitizePdfText(b.metal_type || '—')}</Text>
              {showGst ? (
                <>
                  <Text style={[styles.td, styles.cTax, styles.tdRight, styles.cellNum]}>{fmtInr(b.taxable_inr)}</Text>
                  <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum]}>{fmtInr(b.cgst_inr)}</Text>
                  <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum]}>{fmtInr(b.sgst_inr)}</Text>
                  <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum]}>{fmtInr(b.igst_inr)}</Text>
                  <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum]}>{fmtInr(b.gst_total_inr)}</Text>
                </>
              ) : null}
              <Text style={[styles.td, styles.cNet, styles.tdRight, styles.lastCol, styles.cellNum]}>
                {formatPdfInr(b.total_inr)}
              </Text>
            </View>
          ))}
          {showGst && totals ? (
            <View style={[styles.tableRow, styles.tableRowFull, styles.footerRow]} wrap={false}>
              <Text style={[styles.td, styles.cBill, { fontWeight: 'bold' }]}>TOTAL</Text>
              <Text style={[styles.td, styles.cDate]} />
              <Text style={[styles.td, styles.cCust]} />
              <Text style={[styles.td, styles.cItems]} />
              <Text style={[styles.td, styles.cTax, styles.tdRight, styles.cellNum, { fontWeight: 'bold' }]}>
                {fmtInr(totals.taxable_inr)}
              </Text>
              <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum, { fontWeight: 'bold' }]}>
                {fmtInr(totals.cgst_inr)}
              </Text>
              <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum, { fontWeight: 'bold' }]}>
                {fmtInr(totals.sgst_inr)}
              </Text>
              <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum, { fontWeight: 'bold' }]}>
                {fmtInr(totals.igst_inr)}
              </Text>
              <Text style={[styles.td, styles.cGst, styles.tdRight, styles.cellNum, { fontWeight: 'bold' }]}>
                {fmtInr(totals.gst_total_inr)}
              </Text>
              <Text style={[styles.td, styles.cNet, styles.tdRight, styles.lastCol, styles.cellNum, { fontWeight: 'bold' }]}>
                {fmtInr(totals.net_total_inr)}
              </Text>
            </View>
          ) : null}
        </View>
        <Footer />
      </Page>
    </Document>
  )
}

export function buildGstSalesPeriodLabel(from: string, to: string, onDate: string): string {
  if (onDate) return `On ${formatErpDateDdMmYyyy(onDate)}`
  const f = from ? formatErpDateDdMmYyyy(from) : '—'
  const t = to ? formatErpDateDdMmYyyy(to) : '—'
  if (f !== '—' && t !== '—') return `${f} to ${t}`
  if (f !== '—') return `From ${f}`
  if (t !== '—') return `To ${t}`
  return `Generated ${formatErpDateDdMmYyyy(new Date().toISOString().slice(0, 10))}`
}

export async function previewGstSalesRegisterPdf(
  report: GstSalesRegisterPdfReport,
  opts?: { downloadName?: string; viewerTitle?: string },
): Promise<void> {
  const blob = await pdf(<GstSalesRegisterDocument report={report} />).toBlob()
  const fname = opts?.downloadName || `sales-register-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: opts?.viewerTitle || report.reportTitle || 'Sales bills register',
    text: report.periodLabel,
  })
}