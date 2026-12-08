# Analyse des observations terrain exportées depuis Terrasso (Listes et réglages > Télécharger le CSV).
# Usage : Rscript docs/validation.R terrasso-observations-AAAA-MM-JJ.csv

suppressPackageStartupMessages({
  library(dplyr)
  library(readr)
  library(lubridate)
})

args <- commandArgs(trailingOnly = TRUE)
path <- if (length(args)) args[1] else "terrasso-observations.csv"

obs <- read_csv(path, show_col_types = FALSE) %>%
  mutate(
    observedAt = ymd_hms(observedAt, tz = "UTC") %>% with_tz("Europe/Paris"),
    heure = hour(observedAt) + minute(observedAt) / 60,
    mois = month(observedAt)
  )

nettes <- obs %>%
  filter(predicted %in% c("sun", "shade"), observed %in% c("sun", "shade")) %>%
  mutate(correct = as.integer(predicted == observed))

cat("Observations :", nrow(obs), "| exploitables :", nrow(nettes), "\n\n")

# Matrice de confusion et précision globale
nettes %>%
  count(predicted, observed) %>%
  tidyr::pivot_wider(names_from = observed, values_from = n, values_fill = 0) %>%
  print()

nettes %>%
  summarise(
    precision = mean(correct),
    ic_bas = binom.test(sum(correct), n())$conf.int[1],
    ic_haut = binom.test(sum(correct), n())$conf.int[2],
    faux_soleil = mean(predicted == "sun" & observed == "shade"),
    faux_ombre = mean(predicted == "shade" & observed == "sun")
  ) %>%
  print()

# Précision par source de hauteur et par géométrie de terrasse
nettes %>%
  group_by(heightSource, terraceSource) %>%
  summarise(n = n(), precision = mean(correct), .groups = "drop") %>%
  arrange(desc(n)) %>%
  print()

# Déterminants de l'erreur (petits effectifs : à lire comme exploratoire)
if (nrow(nettes) >= 30 && n_distinct(nettes$correct) == 2) {
  m <- glm(
    correct ~ heightSource + terraceSource + cloud + abs(heure - 13),
    data = nettes %>% mutate(cloud = coalesce(cloud, median(cloud, na.rm = TRUE))),
    family = binomial()
  )
  print(summary(m))
}
