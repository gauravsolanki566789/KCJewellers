import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatPdfInr } from '@/lib/erp-ledger-labels'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'
import { sanitizePdfText } from '@/lib/pdf-text-utils'
import type { ErpBill, ErpBillLine } from '@/components/reseller/erp/erp-ui'
import type { ErpBillSession } from '@/lib/erp-bill-session'

const BORDER = '#1a1814'

const styles = StyleSheet.create({
  page: { padding: 32, fontSize: 9, fontFamily: 'Helvetica', color: '#1a1814' },
  shop: { fontSize: 14, fontWeight: 'bold', textAlign: 'center', marginBottom: 4 },
  title: { fontSize: 12, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
  sub: { fontSize: 9, textAlign: 'center', color: '#444', marginBottom: 12 },
  row: { flexDirection: 'row', marginBottom: 3 },
  label: { width: '28%', color: '#555' },
  value: { width: '72%', fontWeight: 'bold' },
  table: { borderWidth: 1, borderColor: BORDER, marginTop: 14 },
  thr: { flexDirection: 'row', backgroundColor: '#f7f4ef' },
  tr: { flexDirection: 'row' },
  th: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    padding: 4,
    fontSize: 7,
    fontWeight: 'bold',
  },
  td: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    padding: 4,
    fontSize: 8,
  },
  last: { borderRightWidth: 0 },
  right: { textAlign: 'right' },
  totals: { marginTop: 10, alignItems: 'flex-end' },
  totLine: { flexDirection: 'row', width: 220, justifyContent: 'space-between', marginBottom: 2 },
})

export async function previewMetalIssuePdf(opts: {
  bill: ErpBill
  shopName?: string
}): Promise<void> {
  const bill = opts.bill
  const session = (bill.session || {}) as ErpBillSession & Record<string, unknown>
  const line = (bill.lines || [])[0] as ErpBillLine | undefined
  const gross = Number(line?.originalWeightGm ?? line?.gross_weight ?? session.gross_wt_gm) || 0
  const net = Number(line?.weightGm ?? session.metal_gm) || 0
  const purity = Number(line?.purity ?? session.metal_pct) || 100
  const rate = Number(line?.ratePerGram ?? session.metal_rate_per_g) || 0
  const taxable = Number(session.taxable_inr) || (rate > 0 ? Math.round(net * rate * 100) / 100 : 0)
  const cgst = Number(session.cgst_inr) || Math.round((taxable * 0.015) * 100) / 100
  const sgst = Number(session.sgst_inr) || Math.round((taxable * 0.015) * 100) / 100
  const gst = Number(session.gst_total_inr) || cgst + sgst
  const total = Number(bill.total_inr) || taxable + gst

  const doc = (
    <Document>
      <Page size="A4" style={styles.page}>
        <Text style={styles.shop}>{sanitizePdfText(opts.shopName || 'Metal Issue')}</Text>
        <Text style={styles.title}>Metal Issue Bill</Text>
        <Text style={styles.sub}>
          {sanitizePdfText(bill.bill_number)} · {formatErpDateDdMmYyyy(bill.bill_date || bill.created_at)}
        </Text>
        <View style={styles.row}>
          <Text style={styles.label}>Customer</Text>
          <Text style={styles.value}>{sanitizePdfText(bill.customer_name || '—')}</Text>
        </View>
        {session.estimateNarration ? (
          <View style={styles.row}>
            <Text style={styles.label}>Narration</Text>
            <Text style={styles.value}>{sanitizePdfText(String(session.estimateNarration))}</Text>
          </View>
        ) : null}
        <View style={styles.table}>
          <View style={styles.thr}>
            <Text style={[styles.th, { width: '8%' }]}>SI</Text>
            <Text style={[styles.th, { width: '28%' }]}>Description of Goods</Text>
            <Text style={[styles.th, { width: '10%' }]}>HSN</Text>
            <Text style={[styles.th, { width: '7%' }, styles.right]}>Qty</Text>
            <Text style={[styles.th, { width: '12%' }, styles.right]}>Gross Wt (g)</Text>
            <Text style={[styles.th, { width: '12%' }, styles.right]}>Net Wt (g)</Text>
            <Text style={[styles.th, { width: '8%' }, styles.right]}>Purity</Text>
            <Text style={[styles.th, { width: '7%' }, styles.right]}>Rate</Text>
            <Text style={[styles.th, { width: '8%' }, styles.right, styles.last]}>Amount</Text>
          </View>
          <View style={styles.tr}>
            <Text style={[styles.td, { width: '8%' }]}>1</Text>
            <Text style={[styles.td, { width: '28%' }]}>
              {sanitizePdfText(line?.name || 'Waste and Scrap of precious metals')}
            </Text>
            <Text style={[styles.td, { width: '10%' }]}>
              {sanitizePdfText(
                String(
                  line?.hsn_code ??
                    line?.hsn ??
                    (session as { metal_issue_hsn?: string }).metal_issue_hsn ??
                    '711299',
                ),
              )}
            </Text>
            <Text style={[styles.td, { width: '7%' }, styles.right]}>1</Text>
            <Text style={[styles.td, { width: '12%' }, styles.right]}>{gross.toFixed(3)}</Text>
            <Text style={[styles.td, { width: '12%' }, styles.right]}>{net.toFixed(3)}</Text>
            <Text style={[styles.td, { width: '8%' }, styles.right]}>{purity.toFixed(1)}</Text>
            <Text style={[styles.td, { width: '7%' }, styles.right]}>{rate > 0 ? rate.toFixed(2) : '—'}</Text>
            <Text style={[styles.td, { width: '8%' }, styles.right, styles.last]}>
              {formatPdfInr(taxable)}
            </Text>
          </View>
        </View>
        <View style={styles.totals}>
          <View style={styles.totLine}>
            <Text>Taxable</Text>
            <Text>{formatPdfInr(taxable)}</Text>
          </View>
          <View style={styles.totLine}>
            <Text>CGST 1.5%</Text>
            <Text>{formatPdfInr(cgst)}</Text>
          </View>
          <View style={styles.totLine}>
            <Text>SGST 1.5%</Text>
            <Text>{formatPdfInr(sgst)}</Text>
          </View>
          <View style={styles.totLine}>
            <Text style={{ fontWeight: 'bold' }}>Total</Text>
            <Text style={{ fontWeight: 'bold' }}>{formatPdfInr(total)}</Text>
          </View>
        </View>
      </Page>
    </Document>
  )

  const blob = await pdf(doc).toBlob()
  await presentPdfBlob(blob, `${bill.bill_number || 'SIV'}.pdf`, {
    title: `Metal Issue ${bill.bill_number || ''}`,
    text: bill.customer_name || '',
  })
}