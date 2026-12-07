import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer'
import { presentPdfBlob } from '@/lib/pdf-share'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'

export type CounterDaybookPdfEvent = {
  sno: number
  party: string
  department: string
  description: string
  datetime: string
  order_no?: string
  purity?: string | number
  receipt_gm: number
  issue_gm: number
  remaining_gm: number
  pure_gm?: number
}

export type CounterDaybookPdfReport = {
  from: string
  to: string
  shopName?: string
  jewelleryMetal?: 'gold' | 'silver' | null
  counter?: string
  events: CounterDaybookPdfEvent[]
  totals: { receipt_gm: number; issue_gm: number; remaining_gm: number }
}

const styles = StyleSheet.create({
  page: {
    padding: 18,
    fontSize: 7.5,
    fontFamily: 'Helvetica',
    color: '#1a1814',
  },
  shopName: { fontSize: 12, fontWeight: 'bold', marginBottom: 3, textAlign: 'center' },
  title: { fontSize: 11, fontWeight: 'bold', marginBottom: 3, textAlign: 'center' },
  sub: { fontSize: 8, color: '#444', marginBottom: 10, textAlign: 'center' },
  header: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#999',
    paddingBottom: 3,
    marginBottom: 2,
    fontWeight: 'bold',
    fontSize: 7,
  },
  row: {
    flexDirection: 'row',
    paddingVertical: 2.5,
    borderBottomWidth: 0.4,
    borderBottomColor: '#eee',
  },
  total: {
    flexDirection: 'row',
    paddingVertical: 4,
    marginTop: 4,
    fontWeight: 'bold',
    borderTopWidth: 1,
    borderTopColor: '#999',
  },
  sno: { width: '4%' },
  party: { width: '14%' },
  dept: { width: '10%' },
  desc: { width: '16%' },
  dt: { width: '10%' },
  order: { width: '10%' },
  purity: { width: '6%', textAlign: 'right' },
  num: { width: '10%', textAlign: 'right' },
})

function gm(n: number): string {
  if (!Number.isFinite(n)) return '0'
  return (Math.round(n * 1000) / 1000).toFixed(3)
}

function CounterDaybookDocument({ report }: { report: CounterDaybookPdfReport }) {
  const period =
    report.from === report.to
      ? formatErpDateDdMmYyyy(report.from)
      : `${formatErpDateDdMmYyyy(report.from)} – ${formatErpDateDdMmYyyy(report.to)}`
  const counterLabel =
    !report.counter || report.counter === 'all' ? 'all counters' : report.counter
  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page}>
        {report.shopName ? <Text style={styles.shopName}>{report.shopName}</Text> : null}
        <Text style={styles.title}>Counter wise daybook</Text>
        <Text style={styles.sub}>
          Weights in grams
          {report.jewelleryMetal ? ` · metal ${report.jewelleryMetal}` : ''} · {counterLabel} · {period}
        </Text>
        <View style={styles.header}>
          <Text style={styles.sno}>Sno</Text>
          <Text style={styles.party}>Party</Text>
          <Text style={styles.dept}>Department</Text>
          <Text style={styles.desc}>Description</Text>
          <Text style={styles.dt}>Datetime</Text>
          <Text style={styles.order}>Order / Ref</Text>
          <Text style={styles.purity}>Purity</Text>
          <Text style={styles.num}>Receipt</Text>
          <Text style={styles.num}>Issue</Text>
          <Text style={styles.num}>Remaining</Text>
        </View>
        {report.events.map((e) => (
          <View key={`${e.sno}-${e.order_no}-${e.department}`} style={styles.row} wrap={false}>
            <Text style={styles.sno}>{e.sno}</Text>
            <Text style={styles.party}>{e.party || '—'}</Text>
            <Text style={styles.dept}>{e.department}</Text>
            <Text style={styles.desc}>{e.description}</Text>
            <Text style={styles.dt}>
              {/^\d{4}-\d{2}-\d{2}/.test(String(e.datetime || ''))
                ? formatErpDateDdMmYyyy(String(e.datetime).slice(0, 10))
                : e.datetime || '—'}
            </Text>
            <Text style={styles.order}>{e.order_no || '—'}</Text>
            <Text style={styles.purity}>{e.purity !== '' && e.purity != null ? String(e.purity) : '—'}</Text>
            <Text style={styles.num}>{gm(e.receipt_gm)}</Text>
            <Text style={styles.num}>{gm(e.issue_gm)}</Text>
            <Text style={styles.num}>{gm(e.remaining_gm)}</Text>
          </View>
        ))}
        <View style={styles.total}>
          <Text style={{ width: '70%' }}>Total Weight</Text>
          <Text style={styles.num}>{gm(report.totals.receipt_gm)}</Text>
          <Text style={styles.num}>{gm(report.totals.issue_gm)}</Text>
          <Text style={styles.num}>{gm(report.totals.remaining_gm)}</Text>
        </View>
      </Page>
    </Document>
  )
}

export async function previewCounterWiseDaybookPdf(report: CounterDaybookPdfReport) {
  const blob = await pdf(<CounterDaybookDocument report={report} />).toBlob()
  await presentPdfBlob(
    blob,
    `counter-wise-daybook-${report.jewelleryMetal || 'all'}-${report.counter || 'all'}-${report.from}-${report.to}.pdf`,
  )
}
