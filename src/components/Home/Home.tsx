import React from "react";
import {
  IconBrandYoutubeFilled,
  IconFile,
  IconMessageFilled,
  IconScreenShare,
  type IconProps,
} from "@tabler/icons-react";
import { EntryActions } from "../Entry/EntryActions";
import styles from "./Home.module.css";

const features = [
  {
    Icon: IconScreenShare,
    title: "Compartilhe sua tela",
    text: "Transmita uma aba, aplicativo ou a tela inteira para seus amigos.",
  },
  {
    Icon: IconBrandYoutubeFilled,
    title: "Vídeos sincronizados",
    text: "Cole um link do YouTube e todos assistem no mesmo instante.",
  },
  {
    Icon: IconMessageFilled,
    title: "Converse na sala",
    text: "Chat por texto ao lado do vídeo, sem interromper a sessão. Sem pedir microfone ou câmera.",
  },
  {
    Icon: IconFile,
    title: "Seus próprios arquivos",
    text: "Escolha um vídeo do dispositivo e transmita diretamente para a sala.",
  },
];

export const Home = () => (
  <main id="conteudo" className={styles.container}>
    <div className={styles.layout}>
      <section id="inicio" className={styles.primaryCards}>
        <div className={`${styles.hero} ${styles.heroMega}`}>
          <div className={styles.heroInner}>
            <div className={styles.heroContent}>
              <span className={styles.eyebrow}>Sua sessão. Seu cinema.</span>
              <h1 className={styles.heroText}>
                A distância acaba quando o filme começa.
              </h1>
              <p className={styles.subText}>
                Compartilhe sua tela, sincronize vídeos e converse por texto com
                seus amigos em uma sala privada. Sem instalar nada.
              </p>
              <EntryActions />
              <div className={styles.heroActions}>
                <a className={styles.heroSecondary} href="#como-funciona">
                  Como funciona
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="recursos" className={styles.carouselSection}>
        <div className={styles.carouselHeader}>
          <div>
            <span className={styles.sectionKicker}>Tudo no mesmo lugar</span>
            <h2>O essencial para a sessão</h2>
          </div>
        </div>
        <div className={styles.featureGrid}>
          {features.map((feature) => (
            <Feature key={feature.title} {...feature} />
          ))}
        </div>
      </section>

      <section className={styles.howItWorks} aria-labelledby="como-funciona">
        <div className={styles.stepsHeading}>
          <span className={styles.sectionKicker}>Sem complicação</span>
          <h2 id="como-funciona">Comece em segundos</h2>
        </div>
        <div className={styles.stepsGrid}>
          {["Crie uma sala", "Envie o convite", "Escolha o que assistir"].map(
            (step, index) => (
              <div key={step} className={styles.howItWorksCard}>
                <span>{index + 1}</span>
                <h3>{step}</h3>
              </div>
            ),
          )}
        </div>
      </section>
    </div>
  </main>
);

const Feature = ({
  Icon,
  text,
  title,
}: {
  Icon: React.ForwardRefExoticComponent<IconProps>;
  text: string;
  title: string;
}) => (
  <article className={styles.featureCard}>
    <Icon size={44} />
    <h3 className={styles.featureTitle}>{title}</h3>
    <p className={styles.featureText}>{text}</p>
  </article>
);
