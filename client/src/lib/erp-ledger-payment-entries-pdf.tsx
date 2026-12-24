import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import type { ErpLedgerEntry } from '@/components/reseller/erp/erp-ui'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'
import { formatPdfInr } from '@/lib/erp-ledger-labels'
import { formatLedgerMoneyOrMetal, ledgerEntryMetalGm } from '@/lib/erp-ledger-metal'

const ENTRY_LABELS: Record<string, string> = {
  payment_in: 'Payment',
  payment_out: 'Payment',
  suspense_in: 'Suspense',
  bill_advance: 'Bill advance',
  adjustment: 'Adjustment',
  purchase: 'Purchase (PV)',
  expense: 'Expense',
  salary: 'Salary',
  opening: 'Opening',
  opening_balance: 'Opening balance',
}

export type PaymentEntriesPdfMeta = {
  shopName: string
  fromDate?: string
  toDate?: string
  received_inr?: number
  paid_out_inr?: number
  metalColumns?: boolean
}

const styles = StyleSheet.create({
  page: { padding: 24, paddingBottom: 32, fontSize: 7, fontFamily: 'Helvetica', color: '#1a1814' },
  shopName: { fontSize: 13, fontWeight: 'bold', textAlign: 'center', marginBottom: 4 },
  title: { fontSize: 10, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
  sub: { fontSize: 8, color: '#444', textAlign: 'center', marginBottom: 8 },
  summaryRow: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginBottom: 8 },
  summaryItem: { fontSize: 8 },
  tableOuter: { borderWidth: 1, borderColor: '#1a1814', marginTop: 6 },
  tableHeader: { flexDirection: 'row', backgroundColor: '#f7f4ef' },
  tableRow: { flexDirection: 'row' },
  th: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: '#1a1814',
    paddingVertical: 4,
    paddingHorizontal: 2,
    fontSize: 6.5,
    fontWeight: 'bold',
  },
  td: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: '#1a1814',
    paddingVertical: 3,
    paddingHorizontal: 2,
    fontSize: 6.5,
  },
  tdRight: { textAlign: 'right' },
  lastCol: { borderRightWidth: 0 },
  cDate: { width: '9%' },
  cType: { width: '9%' },
  cMetal: { width: '7%' },
  cParty: { width: '18%' },
  cMode: { width: '7%' },
  cRef: { width: '12%' },
  cAmt: { width: '14%' },
  cNar: { width: '24%' },
})

function periodLabel(meta: PaymentEntriesPdfMeta): string {
  const from = meta.fromDate ? formatErpDateDdMmYyyy(meta.fromDate) : ''
  const to = meta.toDate ? formatErpDateDdMmYyyy(meta.toDate) : ''
  if (from && to) return `${from} to ${to}`
  if (from) return `from ${from}`
  if (to) return `to ${to}`
  return ''
}

function PaymentEntriesDocument({
  entries,
  meta,
}: {
  entries: ErpLedgerEntry[]
  meta: PaymentEntriesPdfMeta
}) {
  const showMetal = !!meta.metalColumns
  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page}>
        <Text style={styles.shopName}>{(meta.shopName || 'Shop').toUpperCase()}</Text>
        <Text style={styles.title}>Payment ledger — all entries</Text>
        {periodLabel(meta) ? <Text style={styles.sub}>{periodLabel(meta)}</Text> : null}
        {meta.received_inr != null || meta.paid_out_inr != null ? (
          <View style={styles.summaryRow}>
            {meta.received_inr != null ? (
              <Text style={styles.summaryItem}>Received: {formatPdfInr(meta.received_inr)}</Text>
            ) : null}
            {meta.paid_out_inr != null ? (
              <Text style={styles.summaryItem}>Paid out: {formatPdfInr(meta.paid_out_inr)}</Text>
            ) : null}
          </View>
        ) : null}
        <View style={styles.tableOuter}>
          <View style={styles.tableHeader} fixed>
            <Text style={[styles.th, styles.cDate]}>Date</Text>
            <Text style={[styles.th, styles.cType]}>Type</Text>
            {showMetal ? <Text style={[styles.th, styles.cMetal]}>Metal</Text> : null}
            <Text style={[styles.th, styles.cParty]}>Customer</Text>
            <Text style={[styles.th, styles.cMode]}>Mode</Text>
            <Text style={[styles.th, styles.cRef]}>Reference</Text>
            <Text style={[styles.th, styles.cAmt, styles.tdRight]}>Amount / metal</Text>
            <Text style={[styles.th, styles.cNar, styles.lastCol]}>Narration</Text>
          </View>
          {entries.map((e) => {
            const metalWord =
              e.jewellery_metal === 'gold' ? 'Gold' : e.jewellery_metal === 'silver' ? 'Silver' : '—'
            const party = e.customer_name || e.counterparty_name || '—'
            const ref = e.reference_no || e.pv_number || e.bill_number || '—'
            const amt = formatLedgerMoneyOrMetal(e.amount_inr, ledgerEntryMetalGm(e), { pdfSafe: true })
            return (
              <View key={e.id} style={styles.tableRow} wrap={false}>
                <Text style={[styles.td, styles.cDate]}>{formatErpDateDdMmYyyy(e.entry_date)}</Text>
                <Text style={[styles.td, styles.cType]}>
                  {ENTRY_LABELS[e.entry_type] || e.entry_type}
                </Text>
                {showMetal ? <Text style={[styles.td, styles.cMetal]}>{metalWord}</Text> : null}
                <Text style={[styles.td, styles.cParty]}>{party}</Text>
                <Text style={[styles.td, styles.cMode]}>{String(e.payment_mode || '').toUpperCase()}</Text>
                <Text style={[styles.td, styles.cRef]}>{ref}</Text>
                <Text style={[styles.td, styles.cAmt, styles.tdRight]}>{amt}</Text>
                <Text style={[styles.td, styles.cNar, styles.lastCol]}>{e.narration || ''}</Text>
              </View>
            )
          })}
        </View>
      </Page>
    </Document>
  )
}

export async function previewPaymentEntriesPdf(entries: ErpLedgerEntry[], meta: PaymentEntriesPdfMeta) {
  const blob = await pdf(<PaymentEntriesDocument entries={entries} meta={meta} />).toBlob()
  const fname = `payment-entries-${new Date().toISOString().slice(0, 10)}.pdf`
  await presentPdfBlob(blob, fname, {
    title: meta.shopName ? `${meta.shopName} — payment entries` : 'Payment entries',
    text: fname,
  })
}