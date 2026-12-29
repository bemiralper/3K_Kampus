import DersSaatleriClient from '@/components/akademik/ders-saatleri/DersSaatleriClient';
import CalismaTakvimiClient from '@/components/akademik/calisma-takvimi/CalismaTakvimiClient';
import SinifDersPlanlariClient from '@/components/akademik/sinif-ders-planlari/SinifDersPlanlariClient';
import ProgramKurulumuClient from '@/components/akademik/program-kurulumu/ProgramKurulumuClient';
import OgretmenYoklamalariClient from '@/components/akademik/ogretmen-yoklamalari/OgretmenYoklamalariClient';
import ProgramRevizyonlariClient from '@/components/akademik/program-revizyonlari/ProgramRevizyonlariClient';
import OgrenciProgramlariClient from '@/components/akademik/ozel-ders-yonetimi/OgrenciProgramlariClient';
import OgrenciOzelDersClient from '@/components/akademik/ozel-ders-yonetimi/OgrenciOzelDersClient';
import BirebirOturumlarClient from '@/components/akademik/ozel-ders-yonetimi/BirebirOturumlarClient';
import BirebirTelafiClient from '@/components/akademik/ozel-ders-yonetimi/BirebirTelafiClient';
import PremiumPaketlerClient from '@/components/akademik/ozel-ders-yonetimi/PremiumPaketlerClient';
import HakedisTakibiClient from '@/components/akademik/ozel-ders-yonetimi/HakedisTakibiClient';
import SinifProgramiClient from '@/components/akademik/goruntuleme/SinifProgramiClient';
import OgretmenProgramiClient from '@/components/akademik/goruntuleme/OgretmenProgramiClient';
import DerslikProgramiClient from '@/components/akademik/goruntuleme/DerslikProgramiClient';
import BransProgramiClient from '@/components/akademik/goruntuleme/BransProgramiClient';
import CanliDersDurumuClient from '@/components/akademik/goruntuleme/CanliDersDurumuClient';
import {
  AKADEMIK_GROUPS,
  AKADEMIK_MODULE_LABEL,
  akademikTabHref,
  findAkademikTab,
} from '@/lib/akademik-routes';
import { notFound, redirect } from 'next/navigation';

export const AKADEMIK_TAB_PAGES: Record<string, React.ComponentType> = {
  'ders-saatleri': DersSaatleriClient,
  'haftalik-gun-yapilari': CalismaTakvimiClient,
  'program-kurulumu': ProgramKurulumuClient,
  'sinif-ders-planlari': SinifDersPlanlariClient,
  'ogretmen-yoklamalari': OgretmenYoklamalariClient,
  'program-revizyonlari': ProgramRevizyonlariClient,
  'ogrenci-programlari': OgrenciProgramlariClient,
  'ogrenci-ozel-ders': OgrenciOzelDersClient,
  'birebir-ders-oturumlari': BirebirOturumlarClient,
  'birebir-telafi-dersleri': BirebirTelafiClient,
  'premium-paketler': PremiumPaketlerClient,
  'hakedis-takibi': HakedisTakibiClient,
  'sinif-programi': SinifProgramiClient,
  'ogretmen-programi': OgretmenProgramiClient,
  'derslik-programi': DerslikProgramiClient,
  'brans-programi': BransProgramiClient,
  'canli-ders-durumu': CanliDersDurumuClient,
};

export function generateAkademikStaticParams() {
  return AKADEMIK_GROUPS.flatMap((group) =>
    group.tabs.map((tab) => ({
      group: group.slug,
      tab: tab.segment,
    })),
  );
}

export function akademikTabMetadata(params: { group: string; tab: string }) {
  if (params.group === 'tanimlar' && params.tab === 'ogretmen-uygunluklari') {
    return { title: `Program Kurulumu | Planlama | ${AKADEMIK_MODULE_LABEL}` };
  }
  if (params.group === 'planlama' && params.tab === 'ogretmen-atamalari') {
    return { title: `Sınıf Ders Planları | Planlama | ${AKADEMIK_MODULE_LABEL}` };
  }
  if (params.group === 'planlama' && params.tab === 'ders-programi') {
    return { title: `Program Kurulumu | Planlama | ${AKADEMIK_MODULE_LABEL}` };
  }
  const match = findAkademikTab(params.group, params.tab);
  if (!match) {
    return { title: AKADEMIK_MODULE_LABEL };
  }
  return {
    title: `${match.tab.label} | ${match.group.label} | ${AKADEMIK_MODULE_LABEL}`,
  };
}

export function renderAkademikTabPage(
  params: { group: string; tab: string },
  basePath: string,
) {
  if (params.group === 'tanimlar' && params.tab === 'ogretmen-uygunluklari') {
    redirect(`${akademikTabHref('planlama', 'program-kurulumu', basePath)}?adim=2`);
  }
  if (params.group === 'planlama' && params.tab === 'ogretmen-atamalari') {
    redirect(akademikTabHref('planlama', 'sinif-ders-planlari', basePath));
  }
  if (params.group === 'planlama' && params.tab === 'ders-programi') {
    redirect(`${akademikTabHref('planlama', 'program-kurulumu', basePath)}?adim=3`);
  }
  if (params.group === 'ozel-ders-yonetimi' && params.tab === 'resmi-tatiller') {
    // Muhasebe portalında /admin'e düşmesin
    redirect(basePath.startsWith('/muhasebe') ? '/muhasebe/takvim' : '/admin/takvim/resmi-tatiller');
  }

  const match = findAkademikTab(params.group, params.tab);
  if (!match) {
    notFound();
  }

  const TabComponent = AKADEMIK_TAB_PAGES[params.tab];
  if (!TabComponent) {
    notFound();
  }

  return <TabComponent />;
}
