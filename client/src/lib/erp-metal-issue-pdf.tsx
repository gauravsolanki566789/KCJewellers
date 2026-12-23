import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatPdfInr } from '@/lib/erp-ledger-labels'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'
import { sanitizePdfText } from '@/lib/pdf-text-utils'
import { formatPdfAddressLines } from '@/lib/erp-customer-address-format'
import type { ErpBill, ErpBillLine } from '@/components/reseller/erp/erp-ui'
import type { ErpBillSession } from '@/lib/erp-bill-session'
import type { ErpGstSettings } from '@/lib/erp-tax-invoice-pdf-document'
import type { ErpCustomer } from '@/components/reseller/erp/erp-ui'

function panFromGstin(gstin: string | null | undefined): string {
  const g = String(gstin || '')
    .trim()
    .toUpperCase()
  if (g.length !== 15) return ''
  return g.slice(2, 12)
}

async function enrichMetalIssueBillFromCrm(bill: ErpBill): Promise<ErpBill> {
  const session = { ...((bill.session || {}) as Record<string, unknown>) }
  const hasAddress = String(session.customerAddress || '').trim()
  const hasGst = String(session.customerGst || '').trim()
  if (hasAddress && hasGst) return bill
  if (!bill.customer_id) return bill
  try {
    const axios = (await import('@/lib/axios')).default
    const res = await axios.get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', {
      params: { id: bill.customer_id, limit: 1 },
    })
    const c = res.data.customers?.[0]
    if (!c) return bill
    if (!hasAddress && c.address) session.customerAddress = c.address
    if (!String(session.customerMobile || '').trim() && c.mobile) session.customerMobile = c.mobile
    if (!hasGst && c.gstin) session.customerGst = c.gstin
    const pan = String(c.pan || '').trim() || panFromGstin(c.gstin)
    if (!String(session.customerPan || session.pan || '').trim() && pan) {
      session.customerPan = pan
      session.pan = pan
    }
    return { ...bill, session }
  } catch {
    return bill
  }
}

const BORDER = '#1a1814'

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: 28,
    paddingTop: 22,
    paddingBottom: 32,
    fontSize: 8,
    fontFamily: 'Helvetica',
    color: '#1a1814',
  },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  shopName: { fontSize: 11, fontFamily: 'Helvetica-Bold', fontWeight: 'bold', marginBottom: 3 },
  shopLine: { fontSize: 7.5, lineHeight: 1.35, marginBottom: 1 },
  vchBox: {
    borderWidth: 1,
    borderColor: BORDER,
    minWidth: 150,
    padding: 6,
  },
  vchTitle: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 4,
  },
  vchRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  vchLabel: { fontSize: 7, color: '#444' },
  vchVal: { fontSize: 7, fontFamily: 'Helvetica-Bold', fontWeight: 'bold' },
  toWrap: { marginTop: 14, borderWidth: 0.75, borderColor: BORDER, padding: 8 },
  toTitle: { fontSize: 8, fontFamily: 'Helvetica-Bold', fontWeight: 'bold', marginBottom: 4 },
  table: { borderWidth: 0.75, borderColor: BORDER, marginTop: 12 },
  thr: { flexDirection: 'row', backgroundColor: '#f7f4ef' },
  tr: { flexDirection: 'row' },
  th: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    padding: 3,
    fontSize: 6.5,
    fontFamily: 'Helvetica-Bold',
    fontWeight: 'bold',
    textAlign: 'center',
  },
  td: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: BORDER,
    padding: 3,
    fontSize: 7,
    textAlign: 'center',
  },
  tdLeft: { textAlign: 'left' },
  last: { borderRightWidth: 0 },
  narration: {
    marginTop: 10,
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    fontWeight: 'bold',
    textAlign: 'center',
  },
  valueRow: {
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  valueText: { fontSize: 9, fontFamily: 'Helvetica-Bold', fontWeight: 'bold' },
  signGap: { minHeight: 72, marginTop: 8 },
  signRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  signBlock: { width: '42%', minHeight: 48, justifyContent: 'flex-end' },
  signLabel: { fontSize: 8, fontFamily: 'Helvetica-Bold', fontWeight: 'bold' },
  signLine: { borderTopWidth: 0.75, borderColor: BORDER, marginTop: 36, paddingTop: 4 },
})

function metalIssueNarrationText(session: Record<string, unknown>): string {
  const raw =
    session.metalIssueNarration ??
    session.metal_issue_narration ??
    session.estimateNarration ??
    ''
  return String(raw || '').trim()
}

export async function previewMetalIssuePdf(opts: {
  bill: ErpBill
  shopName?: string
  gst?: ErpGstSettings | null
}): Promise<void> {
  const bill = await enrichMetalIssueBillFromCrm(opts.bill)
  const session = (bill.session || {}) as ErpBillSession & Record<string, unknown>
  const line = (bill.lines || [])[0] as ErpBillLine | undefined
  const gross = Number(line?.originalWeightGm ?? line?.gross_weight ?? session.gross_wt_gm) || 0
  const net = Number(line?.weightGm ?? session.metal_gm) || 0
  const purity = Number(line?.purity ?? session.metal_pct) || 100
  const rate = Number(line?.ratePerGram ?? session.metal_rate_per_g) || 0
  const total = Number(bill.total_inr) || 0
  const particulars = `${String(line?.name || 'Metal').trim()}, Pcs: 1`
  const hsn = String(
    line?.hsn_code ?? line?.hsn ?? session.metal_issue_hsn ?? '711299',
  )
  const narration = metalIssueNarrationText(session).toUpperCase()

  const gst = opts.gst || {}
  const shopName = sanitizePdfText(
    gst.legalName?.trim() || opts.shopName?.trim() || 'Shop',
  )
  const shopAddress = formatPdfAddressLines(gst.address || '')
  const shopPhone = String(gst.phone || '').trim()
  const shopGstin = String(gst.gstin || '').trim()
  const billDate = formatErpDateDdMmYyyy(bill.bill_date || bill.created_at)
  const refNo = String(session.ledger_reference_no || '').trim() || '—'

  const customerName = sanitizePdfText(bill.customer_name || 'Customer')
  const custAddress = formatPdfAddressLines(
    String(session.customerAddress || session.address || ''),
  )
  const custMobile = String(session.customerMobile || session.mobile || '').trim()
  const custPan =
    String(session.customerPan || session.pan || '').trim() || panFromGstin(session.customerGst)
  const custGst = String(session.customerGst || '').trim()

  const doc = (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.headerRow}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={styles.shopName}>{shopName}</Text>
            {shopAddress.map((ln, i) => (
              <Text key={`sa-${i}`} style={styles.shopLine}>
                {sanitizePdfText(ln)}
              </Text>
            ))}
            {shopPhone ? (
              <Text style={styles.shopLine}>PHONE: {sanitizePdfText(shopPhone)}</Text>
            ) : null}
            {shopGstin ? (
              <Text style={styles.shopLine}>GSTIN: {sanitizePdfText(shopGstin)}</Text>
            ) : null}
          </View>
          <View style={styles.vchBox}>
            <Text style={styles.vchTitle}>ISSUE VOUCHER</Text>
            <View style={styles.vchRow}>
              <Text style={styles.vchLabel}>Voucher No</Text>
              <Text style={styles.vchVal}>{sanitizePdfText(bill.bill_number || '—')}</Text>
            </View>
            <View style={styles.vchRow}>
              <Text style={styles.vchLabel}>Date</Text>
              <Text style={styles.vchVal}>{billDate}</Text>
            </View>
            <View style={styles.vchRow}>
              <Text style={styles.vchLabel}>Ref No</Text>
              <Text style={styles.vchVal}>{sanitizePdfText(refNo)}</Text>
            </View>
          </View>
        </View>

        <View style={styles.toWrap}>
          <Text style={styles.toTitle}>TO</Text>
          <Text style={{ fontFamily: 'Helvetica-Bold', fontWeight: 'bold', fontSize: 8 }}>
            {customerName}
          </Text>
          {custAddress.map((ln, i) => (
            <Text key={`ca-${i}`} style={{ marginTop: i === 0 ? 3 : 1, fontSize: 7.5 }}>
              {sanitizePdfText(ln)}
            </Text>
          ))}
          {custMobile ? <Text style={{ marginTop: 2, fontSize: 7.5 }}>MOB: {sanitizePdfText(custMobile)}</Text> : null}
          {custPan ? <Text style={{ marginTop: 2, fontSize: 7.5 }}>PAN NO: {sanitizePdfText(custPan)}</Text> : null}
          {custGst ? (
            <Text style={{ marginTop: 2, fontSize: 7.5 }}>
              Party GSTIN: {sanitizePdfText(custGst)}
            </Text>
          ) : null}
        </View>

        <View style={styles.table}>
          <View style={styles.thr}>
            <Text style={[styles.th, { width: '6%' }]}>Sl No</Text>
            <Text style={[styles.th, { width: '26%' }]}>Particulars</Text>
            <Text style={[styles.th, { width: '9%' }]}>HSN</Text>
            <Text style={[styles.th, { width: '8%' }]}>Purity</Text>
            <Text style={[styles.th, { width: '14%' }]}>Gross WT</Text>
            <Text style={[styles.th, { width: '14%' }]}>Net wt</Text>
            <Text style={[styles.th, { width: '11%' }]}>Rate</Text>
            <Text style={[styles.th, { width: '12%' }, styles.last]}>Total Wt</Text>
          </View>
          <View style={styles.tr}>
            <Text style={[styles.td, { width: '6%' }]}>1.</Text>
            <Text style={[styles.td, styles.tdLeft, { width: '26%' }]}>{sanitizePdfText(particulars)}</Text>
            <Text style={[styles.td, { width: '9%' }]}>{sanitizePdfText(hsn)}</Text>
            <Text style={[styles.td, { width: '8%' }]}>{purity.toFixed(1)}</Text>
            <Text style={[styles.td, { width: '14%' }]}>{gross.toFixed(3)}</Text>
            <Text style={[styles.td, { width: '14%' }]}>{net.toFixed(3)}</Text>
            <Text style={[styles.td, { width: '11%' }]}>{rate > 0 ? rate.toFixed(2) : '—'}</Text>
            <Text style={[styles.td, { width: '12%' }, styles.last]}>{net.toFixed(3)}</Text>
          </View>
        </View>

        {narration ? <Text style={styles.narration}>{sanitizePdfText(narration)}</Text> : null}

        <View style={styles.valueRow}>
          <Text style={styles.valueText}>
            Value of Goods Rs: {formatPdfInr(total)}
          </Text>
        </View>

        <View style={styles.signGap} />

        <View style={styles.signRow}>
          <View style={styles.signBlock}>
            <View style={styles.signLine}>
              <Text style={styles.signLabel}>For Karigar</Text>
            </View>
          </View>
          <View style={styles.signBlock}>
            <View style={styles.signLine}>
              <Text style={styles.signLabel}>For {shopName}</Text>
            </View>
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