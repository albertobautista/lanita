import { headers } from "next/headers";
import { CopyButton } from "@/components/CopyButton";
import { PageHeader } from "@/components/ui";
import { cardBackground } from "@/lib/catalogs";
import { money0, shortDate } from "@/lib/format";
import { getFinance } from "@/lib/page-helpers";
import { widgetKey } from "@/lib/session";
import { widgetScript } from "@/lib/widget-script";

export const metadata = { title: "Widget para iPhone" };

const when = (days: number, date: string) =>
  days < 0 ? `venció hace ${-days} ${days === -1 ? "día" : "días"}` : days === 0 ? "hoy" : days === 1 ? "mañana" : `en ${days} días · ${shortDate(date)}`;

export default async function WidgetPage() {
  const f = await getFinance();
  const w = f.widgetSummary();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const key = widgetKey();
  const script = widgetScript(`${proto}://${host}`);

  return (
    <>
      <PageHeader title="Widget para iPhone" />

      <section className="panel">
        <h2>Así se ve hoy</h2>
        <div className="widget-preview">
          <div>
            <span className="label">Te queda este mes</span>
            <b className={`num widget-big ${w.left >= 0 ? "pos" : "neg"}`}>{money0(w.left)}</b>
          </div>
          <div className="widget-cols">
            {[
              { title: "Próximo pago", item: w.nextPayment, prefix: "" },
              { title: "Próximo corte", item: w.nextCutoff, prefix: "llevas " },
            ].map(({ title, item, prefix }) => (
              <div key={title}>
                <span className="label">{title}</span>
                {item ? (
                  <>
                    <div className="row">
                      <span className="swatch" style={{ background: cardBackground(item.color) }} />
                      <b>{item.card}</b>
                    </div>
                    <div className="num">
                      {prefix}
                      {money0(item.amount)}
                    </div>
                    <div className="small muted">{when(item.days, item.date)}</div>
                  </>
                ) : (
                  <div className="small muted">Nada pendiente</div>
                )}
              </div>
            ))}
          </div>
        </div>
        <p className="small muted">Al tocar el widget se abre Lanita. iOS decide cada cuánto lo actualiza (normalmente cada 15 a 60 minutos).</p>
      </section>

      <section className="panel">
        <h2>Cómo instalarlo</h2>
        {!key ? (
          <p className="hint">El widget necesita que la app tenga contraseña (APP_PASSWORD). Configúrala en el servidor y vuelve a esta página.</p>
        ) : (
          <ol className="steps">
            <li>
              Instala <b>Scriptable</b> desde el App Store (es gratis).
            </li>
            <li>
              <CopyButton text={script} label="Copiar script" className="btn primary sm" /> Abre Scriptable, toca <b>+</b>, pega el texto y cambia el nombre a <b>Lanita</b> (arriba, donde dice “Untitled Script”). Toca <b>Done</b>.
            </li>
            <li>
              Regresa aquí y <CopyButton text={key} label="Copiar clave" className="btn sm" />. En Scriptable toca el script <b>Lanita</b>: te pedirá la clave, ya pegada; toca <b>Guardar</b> y verás el widget con tus datos.
            </li>
            <li>
              En tu pantalla de inicio mantén presionado un espacio vacío, toca <b>Editar › Agregar widget</b>, busca <b>Scriptable</b> y elige el tamaño mediano. Luego mantén presionado el widget, toca <b>Editar widget</b> y en <b>Script</b> elige <b>Lanita</b>.
            </li>
          </ol>
        )}
        <p className="hint">
          La clave solo sirve para leer estas cifras; no deja entrar a la app ni cambiar nada. Se guarda en el llavero del iPhone, no en el script. Si cambias la contraseña de Lanita, la clave cambia y el widget te pedirá la nueva al tocarlo en Scriptable.
        </p>
      </section>
    </>
  );
}
