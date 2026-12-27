'use client'

import { Suspense, useEffect, useMemo } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@/hooks/useAuth'
import type { WholesaleUserFields } from '@/lib/customer-tier'
import { PROFILE_DIGI_PATH, RESELLER_ERP_PATH } from '@/lib/routes'
import { getResellerErpModule, type ResellerErpModuleId } from '@/lib/reseller-erp-modules'
import { ResellerErpAccessGate, ResellerErpShell } from '@/components/reseller/erp/ResellerErpShell'
import { erpBtnPrimary } from '@/components/reseller/erp/erp-ui'
import { ErpBillingWorkspace } from '@/components/reseller/erp/ErpBillingWorkspace'
import { ErpEstimationsWorkspace } from '@/components/reseller/erp/ErpEstimationsWorkspace'
import { ErpApprovalIssueWorkspace } from '@/components/reseller/erp/ErpApprovalIssueWorkspace'
import { ErpMetalIssueWorkspace } from '@/components/reseller/erp/ErpMetalIssueWorkspace'
import { ErpSalesBillsWorkspace } from '@/components/reseller/erp/ErpSalesBillsWorkspace'
import { ErpSalesReturnWorkspace } from '@/components/reseller/erp/ErpSalesReturnWorkspace'
import { ErpCreditDebitNotesWorkspace } from '@/components/reseller/erp/ErpCreditDebitNotesWorkspace'
import { ErpLedgerWorkspace } from '@/components/reseller/erp/ErpLedgerWorkspace'
import { ErpHardwareWorkspace } from '@/components/reseller/erp/ErpHardwareWorkspace'
import { ErpPrintFormatsWorkspace } from '@/components/reseller/erp/ErpPrintFormatsWorkspace'
import { ErpEstimateNarrationsWorkspace } from '@/components/reseller/erp/ErpEstimateNarrationsWorkspace'
import { ErpDesignMasterWorkspace } from '@/components/reseller/erp/ErpDesignMasterWorkspace'
import { ErpProductsWorkspace } from '@/components/reseller/erp/ErpProductsWorkspace'
import { ErpRunningTagsWorkspace } from '@/components/reseller/erp/ErpRunningTagsWorkspace'
import { ErpFloorsWorkspace } from '@/components/reseller/erp/ErpFloorsWorkspace'
import { ErpTagSplitWorkspace } from '@/components/reseller/erp/ErpTagSplitWorkspace'
import { ErpTagEditingWorkspace } from '@/components/reseller/erp/ErpTagEditingWorkspace'
import { ErpTagLookupWorkspace } from '@/components/reseller/erp/ErpTagLookupWorkspace'
import { ErpUsersWorkspace } from '@/components/reseller/erp/ErpUsersWorkspace'
import { ErpBackupWorkspace } from '@/components/reseller/erp/ErpBackupWorkspace'
import { ErpOperatorGate } from '@/components/reseller/erp/ErpOperatorLogin'
import { ErpJainavGate } from '@/components/reseller/erp/ErpQuickNav'
import { ErpShadowWorkspace } from '@/components/reseller/erp/ErpShadowWorkspace'
import { ErpStockReportWorkspace } from '@/components/reseller/erp/ErpStockReportWorkspace'
import { ErpProfitsWorkspace } from '@/components/reseller/erp/ErpProfitsWorkspace'
import { ErpStockCheckWorkspace } from '@/components/reseller/erp/ErpStockCheckWorkspace'
import { ErpJainavLedgerWorkspace } from '@/components/reseller/erp/ErpJainavLedgerWorkspace'
import { ErpJainavBillsWorkspace } from '@/components/reseller/erp/ErpJainavBillsWorkspace'
import { ErpJainavEstimatesWorkspace } from '@/components/reseller/erp/ErpJainavEstimatesWorkspace'
import { ErpOfflineWorkspace } from '@/components/reseller/erp/ErpOfflineWorkspace'
import { ErpCustomerRoutingWorkspace } from '@/components/reseller/erp/ErpCustomerRoutingWorkspace'
import { ErpMetalRoutingWorkspace } from '@/components/reseller/erp/ErpMetalRoutingWorkspace'
import { useErpOperator } from '@/context/ErpOperatorContext'
import { isJainavModule } from '@/lib/reseller-erp-modules'
import { useErpNavVisibility } from '@/hooks/useErpNavVisibility'
import { moduleRequiresJainavUnlock } from '@/lib/erp-nav-visibility'
import { ErpGstInvoiceItemsPanel } from '@/components/reseller/erp/ErpGstInvoiceItemsPanel'
import { ErpTaxInvoiceTemplatePanel } from '@/components/reseller/erp/ErpTaxInvoiceTemplatePanel'
import { ErpRolWorkspace } from '@/components/reseller/erp/ErpRolWorkspace'
import { ErpOrderManagementWorkspace } from '@/components/reseller/erp/ErpOrderManagementWorkspace'
import { ErpOrderTakingWorkspace } from '@/components/reseller/erp/ErpOrderTakingWorkspace'
import {
  CustomersWorkspace,
  ErpFallbackPanel,
  IntegrationsWorkspace,
  ReportsWorkspace,
  ScannerWorkspace,
  SettingsWorkspace,
} from '@/components/reseller/erp/ResellerErpWorkspaces'
import { ErpSlabsWorkspace } from '@/components/reseller/erp/ErpSlabsWorkspace'

function ModuleBody({ moduleId }: { moduleId: ResellerErpModuleId }) {
  const auth = useAuth()
  const rfidEnabled = !!(auth.user as WholesaleUserFields | null)?.reseller_rfid_enabled

  switch (moduleId) {
    case 'customers':
      return <CustomersWorkspace />
    case 'customer-routing':
      return <ErpCustomerRoutingWorkspace />
    case 'metal-routing':
      return <ErpMetalRoutingWorkspace />
    case 'ledger':
      return <ErpLedgerWorkspace />
    case 'products':
      return <ErpProductsWorkspace />
    case 'running-tags':
      return <ErpRunningTagsWorkspace />
    case 'design-master':
      return <ErpDesignMasterWorkspace />
    case 'floors':
      return <ErpFloorsWorkspace />
    case 'hardware':
      return <ErpHardwareWorkspace />
    case 'print-formats':
      return <ErpPrintFormatsWorkspace />
    case 'estimate-narrations':
      return <ErpEstimateNarrationsWorkspace />
    case 'billing':
      return (
        <Suspense fallback={<div className="py-8 text-center text-sm text-[var(--color-jewelry-black,#1a1814)]/55">Loading billing…</div>}>
          <ErpBillingWorkspace />
        </Suspense>
      )
    case 'sales-bills':
      return <ErpSalesBillsWorkspace />
    case 'credit-bills':
      return <ErpCreditDebitNotesWorkspace kind="credit" />
    case 'debit-notes':
      return <ErpCreditDebitNotesWorkspace kind="debit" />
    case 'sales-return':
      return <ErpSalesReturnWorkspace />
    case 'orders':
      return <ErpOrderManagementWorkspace />
    case 'order-taking':
      return <ErpOrderTakingWorkspace />
    case 'estimations':
      return <ErpEstimationsWorkspace />
    case 'approval-issue':
      return <ErpApprovalIssueWorkspace />
    case 'metal-issue':
      return <ErpMetalIssueWorkspace />
    case 'rol':
      return <ErpRolWorkspace />
    case 'sales-reports':
      return <ReportsWorkspace />
    case 'slabs':
      return <ErpSlabsWorkspace />
    case 'scanner':
      return <ScannerWorkspace />
    case 'integrations':
      return <IntegrationsWorkspace />
    case 'gst':
      return (
        <div className="space-y-4">
          <SettingsWorkspace
            settingsKey="gst"
            fields={[
              { key: 'gstin', label: 'Business GSTIN', placeholder: '33AADFJ4897R1ZJ' },
              { key: 'legalName', label: 'Legal name / shop name on invoice' },
              {
                key: 'address',
                label: 'Business address (on invoice)',
                placeholder: '2ND FLOOR, OLD NO.34, NEW NO.21, BOTHRA EMPORIUM…',
                multiline: true,
              },
              { key: 'phone', label: 'Phone / contact', placeholder: '044-43593474' },
              { key: 'email', label: 'E-mail (on invoice)', placeholder: 'bnmarlechasilver@gmail.com' },
              { key: 'placeOfSupply', label: 'Default place of supply (optional — enter per bill in billing)' },
              { key: 'businessIsLlp', label: 'Is business a LLP?', variant: 'toggle' },
              {
                key: 'llpNo',
                label: 'LLP NO.',
                placeholder: 'ACP-0955',
                showIf: { field: 'businessIsLlp', value: 'true' },
              },
            ]}
          />
          <ErpTaxInvoiceTemplatePanel variant="bill" />
          <ErpGstInvoiceItemsPanel />
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
              Payment details (on invoice)
            </p>
            <SettingsWorkspace
              settingsKey="bank"
              fields={[
                { key: 'bankName', label: 'Bank name', placeholder: 'HDFC BANK' },
                { key: 'accountName', label: 'Account name', placeholder: 'JPJEWELLERY' },
                { key: 'accountNo', label: 'Account number' },
                { key: 'ifsc', label: 'IFSC code' },
                { key: 'branch', label: 'Branch' },
              ]}
            />
          </div>
        </div>
      )
    case 'e-invoice':
      return (
        <div className="space-y-3">
          <SettingsWorkspace
            settingsKey="einvoice"
            fields={[
              {
                key: 'apiUrl',
                label: 'E-invoice API URL',
                placeholder: 'https://my.gstzen.in/~gstzen/a/post-einvoice-data/einvoice-json/',
              },
              {
                key: 'apiKey',
                label: 'API token (Token header)',
                placeholder: 'Sandbox: de3a3a01-273a-4a81-8b75-13fe37f14dc6',
              },
              { key: 'apiSecret', label: 'API secret (optional)', type: 'password' },
              { key: 'useSandbox', label: 'Use sandbox mode (yes/no)', placeholder: 'yes' },
            ]}
          />
          <ErpTaxInvoiceTemplatePanel variant="e-invoice" compact />
        </div>
      )
    case 'e-way':
      return (
        <div className="space-y-3">
          <p className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-950">
            E-way uses the same GSTZen token if e-way API key is empty. Default URL:{' '}
            <span className="font-mono text-[11px]">my.gstzen.in/.../ewbapi/create/</span>
          </p>
          <SettingsWorkspace
            settingsKey="eway"
            fields={[
              {
                key: 'apiUrl',
                label: 'E-way bill API URL',
                placeholder: 'https://my.gstzen.in/~gstzen/a/ewbapi/create/',
              },
              { key: 'apiKey', label: 'API token', placeholder: 'Same as e-invoice token' },
              { key: 'gstin', label: 'Transporter GSTIN' },
            ]}
          />
          <ErpTaxInvoiceTemplatePanel variant="e-way" compact />
        </div>
      )
    case 'tally':
      return (
        <SettingsWorkspace
          settingsKey="tally"
          fields={[
            { key: 'enabled', label: 'Enable day book export', placeholder: 'yes' },
            { key: 'company', label: 'Tally company name (exact, as in TallyPrime)' },
            {
              key: 'serverUrl',
              label: 'Tally on this PC',
              placeholder: 'http://localhost:9000',
            },
            { key: 'salesLedger', label: 'Sales ledger (exact Tally name)', placeholder: 'Sales' },
            { key: 'purchaseLedger', label: 'Purchase ledger', placeholder: 'Purchase Account' },
            { key: 'cashLedger', label: 'Cash ledger', placeholder: 'Cash' },
            { key: 'bankLedger', label: 'Bank ledger', placeholder: 'Bank' },
            { key: 'apiKey', label: 'API / secret key (optional)', type: 'password' },
            { key: 'notes', label: 'Sync notes' },
          ]}
        />
      )
    case 'rate-uncut':
      return (
        <SettingsWorkspace
          settingsKey="rateUncut"
          fields={[
            { key: 'silverUncut', label: 'Silver uncut ₹/g' },
            { key: 'goldUncut', label: 'Gold uncut ₹/g' },
            { key: 'notes', label: 'Notes' },
          ]}
        />
      )
    case 'barcoding':
      return (
        <SettingsWorkspace
          settingsKey="barcoding"
          fields={[
            { key: 'labelFormat', label: 'Label format' },
            { key: 'prefix', label: 'Barcode prefix' },
            { key: 'notes', label: 'Notes' },
          ]}
        />
      )
    case 'tag-splitting':
      return <ErpTagSplitWorkspace rfidEnabled={rfidEnabled} />
    case 'tag-lookup':
      return <ErpTagLookupWorkspace />
    case 'tag-editing':
      return <ErpTagEditingWorkspace />
    case 'erp-users':
      return <ErpUsersWorkspace />
    case 'backup':
      return <ErpBackupWorkspace />
    case 'offline':
      return <ErpOfflineWorkspace />
    case 'jainav':
      return (
        <ErpJainavGate>
          <ErpShadowWorkspace embedded />
        </ErpJainavGate>
      )
    case 'jainav-bills':
      return (
        <ErpJainavGate>
          <ErpJainavBillsWorkspace />
        </ErpJainavGate>
      )
    case 'jainav-estimates':
      return (
        <ErpJainavGate>
          <ErpJainavEstimatesWorkspace />
        </ErpJainavGate>
      )
    case 'jainav-ssr':
      return (
        <ErpJainavGate>
          <ErpSalesReturnWorkspace laneMode />
        </ErpJainavGate>
      )
    case 'stock-reports':
      return (
        <ErpJainavGate>
          <ErpStockReportWorkspace />
        </ErpJainavGate>
      )
    case 'stock-check':
      return (
        <ErpJainavGate>
          <ErpStockCheckWorkspace />
        </ErpJainavGate>
      )
    case 'jainav-ledger':
      return (
        <ErpJainavGate>
          <ErpJainavLedgerWorkspace />
        </ErpJainavGate>
      )
    case 'profits':
      return (
        <ErpJainavGate>
          <ErpProfitsWorkspace />
        </ErpJainavGate>
      )
    default:
      return <ErpFallbackPanel />
  }
}

function ModulePageContent() {
  const params = useParams()
  const router = useRouter()
  const { canAccessModule, shadowUnlocked } = useErpOperator()
  const { navVisibility } = useErpNavVisibility()
  const raw = typeof params?.module === 'string' ? params.module : Array.isArray(params?.module) ? params.module[0] : ''
  const mod = useMemo(() => getResellerErpModule(raw), [raw])

  useEffect(() => {
    if (raw === 'shadow') {
      router.replace('/reseller/erp/jainav')
    }
  }, [raw, router])

  useEffect(() => {
    if (raw === 'digigold' || raw === 'digisilver') {
      router.replace(PROFILE_DIGI_PATH)
    }
  }, [raw, router])

  if (raw === 'shadow') {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-[var(--color-jewelry-black,#1a1814)]/55">
        Redirecting…
      </div>
    )
  }

  if (raw === 'digigold' || raw === 'digisilver') {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-[var(--color-jewelry-black,#1a1814)]/55">
        Redirecting to Profile → DigiGold / DigiSilver…
      </div>
    )
  }

  if (!mod) {
    return (
      <ResellerErpShell title="Module not found">
        <Link href={RESELLER_ERP_PATH} className={erpBtnPrimary}>
          ERP home
        </Link>
      </ResellerErpShell>
    )
  }

  if (!canAccessModule(mod.id)) {
    return (
      <ResellerErpShell title="Access denied">
        <p className="mb-4 text-sm text-[var(--color-jewelry-black,#1a1814)]/70">
          Your ERP account does not have access to <strong>{mod.title}</strong>.
        </p>
        <Link href={RESELLER_ERP_PATH} className={erpBtnPrimary}>
          Back to ERP home
        </Link>
      </ResellerErpShell>
    )
  }

  if (mod && moduleRequiresJainavUnlock(mod.id, navVisibility) && !shadowUnlocked) {
    return (
      <ResellerErpShell title={mod.title}>
        <ErpJainavGate>
          <span />
        </ErpJainavGate>
      </ResellerErpShell>
    )
  }

  return (
    <ResellerErpShell title={mod.title}>
      <ModuleBody moduleId={mod.id} />
    </ResellerErpShell>
  )
}

export default function ResellerErpModulePageClient() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center text-[var(--color-jewelry-black,#1a1814)]/60">
          Loading module…
        </div>
      }
    >
      <ResellerErpAccessGate>
        <ErpOperatorGate>
          <ModulePageContent />
        </ErpOperatorGate>
      </ResellerErpAccessGate>
    </Suspense>
  )
}
