import { Html, Head, Main, NextScript } from 'next/document';
import React from 'react';

import { traceRate } from '@/server/traceRate';

const MyDocument = () => (
    <Html lang="en" data-trace-rate={process.env.OTEL_EXPORTER_OTLP_ENDPOINT ? traceRate() : undefined}>
        <Head>
            <link rel="preload" href="/fonts/roboto-regular-webfont.woff2" as="font" type="font/woff2" crossOrigin="" />
            <link rel="preload" href="/fonts/roboto-bold-webfont.woff2" as="font" type="font/woff2" crossOrigin="" />
            <link rel="apple-touch-icon" sizes="180x180" href="/images/apple-touch-icon.png" />
            <link rel="icon" type="image/png" sizes="32x32" href="/images/favicon_32.png" />
            <link rel="icon" type="image/png" sizes="16x16" href="/images/favicon_16.png" />
        </Head>
        <body>
            <Main />
            <NextScript />
        </body>
    </Html>
);

export default MyDocument;
