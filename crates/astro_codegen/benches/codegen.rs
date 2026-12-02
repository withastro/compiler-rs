use astro_codegen::css_scoping::scope_css;
use astro_codegen::{ScopedStyleStrategy, TransformOptions, transform};
use oxc_allocator::Allocator;
use oxc_parser::{ParseOptions, Parser};
use oxc_span::SourceType;

fn default_options() -> TransformOptions {
    TransformOptions {
        filename: Some("Component.astro".to_string()),
        internal_url: Some("http://localhost:3000/".to_string()),
        astro_global_args: Some("\"https://astro.build\"".to_string()),
        ..Default::default()
    }
}

/// Parse once upfront, then benchmark the full codegen pass (scanner + printer).
fn bench_codegen(bencher: divan::Bencher<'_, '_>, source: &str) {
    let allocator = Allocator::default();
    let source_type = SourceType::astro();
    let ret = Parser::new(&allocator, source, source_type)
        .with_options(ParseOptions::default())
        .parse_astro();

    bencher.bench_local(|| transform(&allocator, source, default_options(), &ret.root));
}

#[divan::bench]
fn favicon(bencher: divan::Bencher<'_, '_>) {
    bench_codegen(bencher, include_str!("fixtures/Favicon.astro"));
}

#[divan::bench]
fn pill_link(bencher: divan::Bencher<'_, '_>) {
    bench_codegen(bencher, include_str!("fixtures/PillLink.astro"));
}

#[divan::bench]
fn seo(bencher: divan::Bencher<'_, '_>) {
    bench_codegen(bencher, include_str!("fixtures/SEO.astro"));
}

#[divan::bench]
fn social_links(bencher: divan::Bencher<'_, '_>) {
    bench_codegen(bencher, include_str!("fixtures/SocialLinks.astro"));
}

#[divan::bench]
fn header_drop_down(bencher: divan::Bencher<'_, '_>) {
    bench_codegen(bencher, include_str!("fixtures/HeaderDropDown.astro"));
}

const STYLES: &str = include_str!("fixtures/styles.css");

fn bench_scope_css(bencher: divan::Bencher<'_, '_>, css: &str) {
    bencher.bench_local(|| scope_css(css, "abc123", ScopedStyleStrategy::Attribute));
}

#[divan::bench]
fn scope_css_small(bencher: divan::Bencher<'_, '_>) {
    bench_scope_css(
        bencher,
        ".a > p:hover { color: red }\n:global(body) .a { margin: 0 }",
    );
}

#[divan::bench]
fn scope_css_medium(bencher: divan::Bencher<'_, '_>) {
    bench_scope_css(bencher, STYLES);
}

#[divan::bench]
fn scope_css_large(bencher: divan::Bencher<'_, '_>) {
    bench_scope_css(bencher, &STYLES.repeat(20));
}

fn main() {
    divan::main();
}
